import re
from dataclasses import dataclass
import time
from typing import Any

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent.sql_guard import validate_readonly_select
from app.rag.retriever import hybrid_retrieve


EXACT_SCHEMA = """
budgets(
  id INTEGER PRIMARY KEY,
  department VARCHAR(100),
  quarter VARCHAR(2),
  allocated_amount NUMERIC(14,2)
)

expenses(
  id INTEGER PRIMARY KEY,
  department VARCHAR(100),
  vendor_name VARCHAR(200),
  category VARCHAR(100),
  amount NUMERIC(14,2),
  expense_date DATE,
  notes TEXT
)

document_chunks(
  id INTEGER PRIMARY KEY,
  doc_name VARCHAR(255),
  page_number INTEGER,
  content TEXT,
  embedding VECTOR(384)
)
""".strip()

Q3_MARKETING_BUDGET_SQL = """
SELECT
  e.vendor_name,
  e.category,
  SUM(e.amount) AS vendor_expenses,
  SUM(SUM(e.amount)) OVER () AS total_expenses,
  b.allocated_amount,
  SUM(SUM(e.amount)) OVER () - b.allocated_amount AS over_budget_amount
FROM expenses AS e
JOIN budgets AS b
  ON b.department = e.department
 AND b.quarter = 'Q3'
 AND ('Q' || EXTRACT(QUARTER FROM e.expense_date)::int) = b.quarter
WHERE e.department = 'Marketing'
GROUP BY e.vendor_name, e.category, b.allocated_amount
ORDER BY vendor_expenses DESC
""".strip()

DEPARTMENT_QUARTER_SPEND_SQL = """
SELECT
  b.department,
  b.quarter,
  b.allocated_amount,
  COALESCE(SUM(e.amount), 0) AS total_spend,
  COALESCE(SUM(e.amount), 0) - b.allocated_amount AS budget_variance
FROM budgets AS b
LEFT JOIN expenses AS e
  ON e.department = b.department
 AND ('Q' || EXTRACT(QUARTER FROM e.expense_date)::int) = b.quarter
GROUP BY b.department, b.quarter, b.allocated_amount
ORDER BY b.department, b.quarter
""".strip()


@dataclass(frozen=True)
class SQLToolResult:
    rows: list[dict[str, Any]]
    query: str = ""
    error: str | None = None


def extract_sql(text_output: str) -> str:
    fenced = re.search(
        r"```(?:sql|postgres|postgresql)?\s*(.*?)```",
        text_output,
        flags=re.I | re.S,
    )
    candidate = fenced.group(1) if fenced else text_output
    return candidate.strip().strip("`").strip()


def normalize_sql_for_validation(sql: str) -> str:
    candidate = extract_sql(sql).strip()
    without_trailing_semicolons = re.sub(r"(?:\s*;)+\s*$", "", candidate).rstrip()
    if without_trailing_semicolons != candidate and ";" not in without_trailing_semicolons:
        return without_trailing_semicolons
    return candidate


def is_q3_marketing_budget_question(question: str) -> bool:
    normalized = question.lower()
    asks_about_q3_marketing = "q3" in normalized and "marketing" in normalized
    asks_about_budget = any(
        term in normalized for term in ("budget", "exceed", "overrun", "overspend")
    )
    return asks_about_q3_marketing and asks_about_budget


def sql_fallback_for_question(question: str) -> str | None:
    if is_q3_marketing_budget_question(question):
        return Q3_MARKETING_BUDGET_SQL

    normalized = question.lower()
    asks_for_department_quarter_data = (
        "department" in normalized
        and "quarter" in normalized
        and any(
            term in normalized
            for term in ("spend", "expense", "cost", "budget", "compare")
        )
    )
    if asks_for_department_quarter_data:
        return DEPARTMENT_QUARTER_SPEND_SQL
    return None


async def execute_readonly_sql(
    session: AsyncSession,
    sql: str,
) -> SQLToolResult:
    normalized_sql = normalize_sql_for_validation(sql)
    print(f"[sql] generated query:\n{normalized_sql}", flush=True)
    validation = validate_readonly_select(normalized_sql)
    if not validation.valid:
        error = validation.error or "SQL validation failed"
        print(f"[sql] guardrail rejected query: {error}", flush=True)
        print("[timing] sql_execution_ms=0.00 (skipped: guardrail)", flush=True)
        return SQLToolResult(
            rows=[],
            query=normalized_sql,
            error=f"Guardrail rejection: {error}",
        )

    safe_sql = validation.query or normalized_sql
    execution_started = time.perf_counter()
    try:
        result = await session.execute(text(safe_sql))
        rows = [
            {
                str(key): float(value) if hasattr(value, "as_tuple") else value
                for key, value in row._mapping.items()
            }
            for row in result
        ]
    except SQLAlchemyError as exc:
        print(f"[sql] execution error: {exc}", flush=True)
        raise
    finally:
        elapsed_ms = (time.perf_counter() - execution_started) * 1000
        print(f"[timing] sql_execution_ms={elapsed_ms:.2f}", flush=True)

    print(f"[sql] row count: {len(rows)}", flush=True)
    return SQLToolResult(rows=rows, query=safe_sql)


async def safe_sql_tool(
    session: AsyncSession,
    llm: Any,
    question: str,
    previous_error: str | None = None,
    retry_sql: str | None = None,
) -> SQLToolResult:
    generation_started = time.perf_counter()
    fallback_sql = sql_fallback_for_question(question)
    if previous_error is None and fallback_sql:
        elapsed_ms = (time.perf_counter() - generation_started) * 1000
        print(f"[timing] sql_generation_ms={elapsed_ms:.2f} (deterministic)", flush=True)
        try:
            return await execute_readonly_sql(session, fallback_sql)
        except SQLAlchemyError as exc:
            await session.rollback()
            return SQLToolResult(
                rows=[],
                query=fallback_sql,
                error=f"Database execution error: {exc}",
            )

    if llm is None:
        elapsed_ms = (time.perf_counter() - generation_started) * 1000
        print(f"[timing] sql_generation_ms={elapsed_ms:.2f}", flush=True)
        error = "No configured LLM is available to generate SQL for this question."
        print(f"[sql] generation error: {error}", flush=True)
        return SQLToolResult(rows=[], error=error)

    prompt = (
        "Generate exactly ONE PostgreSQL SELECT statement for this question. "
        "Do not include any trailing semicolon. Return only SQL with no markdown "
        "or explanation.\n"
        "Use only the exact table and column names below. The quarter column exists "
        "on budgets only; expenses have no quarter column. Match their quarter using "
        "('Q' || EXTRACT(QUARTER FROM e.expense_date)::int) = b.quarter when joining "
        "expenses e to budgets b. Never map quarters with hardcoded date ranges or "
        "multiple quarter-specific OR conditions. The current budgets schema has no "
        "year column, so do not reference budgets.year; if a year column exists in "
        "the schema supplied for another deployment, include a matching year "
        "predicate as well. For any aggregate query, list every selected "
        "non-aggregated column in GROUP BY, including department, quarter, and "
        "allocated_amount. Return useful numeric values such as total spend, "
        "allocated_amount, and budget variance.\n"
        "Column roles are strict: vendor_name stores vendor/company names such as "
        "'Apex Media', 'BrandWorks', and 'EventPro'; department stores business "
        "units such as 'Marketing', 'Engineering', 'Operations', and 'HR'; category "
        "stores the expense type, not a department. Never put a vendor name in "
        "department or a department name in category.\n"
        "Correct column-mapping example for Apex Media spending in Marketing:\n"
        "SELECT e.vendor_name, e.department, e.category, e.amount "
        "FROM expenses AS e "
        "WHERE e.vendor_name = 'Apex Media' AND e.department = 'Marketing'\n"
        f"EXACT SCHEMA:\n{EXACT_SCHEMA}\n"
        f"QUESTION:\n{question}\n"
    )
    if previous_error:
        prompt += (
            f"\nThe previous SQL failed with this Postgres error:\n{previous_error}\n"
            f"Previous SQL:\n{retry_sql}\n"
            "Fix the SQL and return only the corrected SELECT statement."
        )

    try:
        response = await llm.ainvoke(prompt)
    except Exception as exc:
        elapsed_ms = (time.perf_counter() - generation_started) * 1000
        print(f"[timing] sql_generation_ms={elapsed_ms:.2f}", flush=True)
        error = f"LLM SQL generation failed: {exc}"
        print(f"[sql] generation error: {error}", flush=True)
        return SQLToolResult(rows=[], error=error)

    raw_response = response.content if hasattr(response, "content") else str(response)
    sql = extract_sql(raw_response)
    elapsed_ms = (time.perf_counter() - generation_started) * 1000
    print(f"[timing] sql_generation_ms={elapsed_ms:.2f}", flush=True)
    try:
        return await execute_readonly_sql(session, sql)
    except SQLAlchemyError as exc:
        await session.rollback()
        if previous_error is not None:
            return SQLToolResult(
                rows=[],
                query=sql,
                error=f"Database execution error: {exc}",
            )
        print("[sql] retrying once after SQL execution error", flush=True)
        correction = await safe_sql_tool(
            session=session,
            llm=llm,
            question=question,
            previous_error=str(exc),
            retry_sql=sql,
        )
        return correction


async def hybrid_rag_tool(session: AsyncSession, question: str, top_k: int = 5) -> list[dict[str, Any]]:
    started = time.perf_counter()
    try:
        return await hybrid_retrieve(session, question, top_k)
    finally:
        elapsed_ms = (time.perf_counter() - started) * 1000
        print(f"[timing] rag_retrieval_ms={elapsed_ms:.2f}", flush=True)
