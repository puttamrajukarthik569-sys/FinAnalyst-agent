import json
import logging
import shutil
import tempfile
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator

from fastapi import Depends, FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent.graph import run_agent
from app.config import get_settings
from app.db.database import SessionLocal, init_db
from app.db.models import DocumentChunk
from app.db.seed import seed_database
from app.rag.ingest import ingest_pdf


logger = logging.getLogger(__name__)
settings = get_settings()
CFO_APPROVAL_THRESHOLD = 15_000
QOQ_SPEND_SPIKE_THRESHOLD_PCT = 20


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    try:
        async with SessionLocal() as session:
            policy_path = await seed_database(session)
            sample_chunk_count = await session.scalar(
                select(func.count())
                .select_from(DocumentChunk)
                .where(DocumentChunk.doc_name == policy_path.name)
            )
            sample_embedding_count = await session.scalar(
                select(func.count())
                .select_from(DocumentChunk)
                .where(
                    DocumentChunk.doc_name == policy_path.name,
                    DocumentChunk.embedding.is_not(None),
                )
            )
            if not sample_chunk_count or (
                settings.rag_dense_enabled and not sample_embedding_count
            ):
                indexed_count = await ingest_pdf(
                    session,
                    policy_path,
                    use_dense_embeddings=settings.rag_dense_enabled,
                )
                logger.info(
                    "[startup] indexed sample policy chunks=%d dense_embeddings=%s",
                    indexed_count,
                    settings.rag_dense_enabled,
                )
    except Exception:
        logger.exception("[startup] seed initialization failed; API is starting without seeded data")
    yield


app = FastAPI(
    title="FinPulse AI",
    version="1.0.0",
    description="Agentic SQL + Hybrid RAG financial analyst",
    lifespan=lifespan,
)
cors_origins = set(settings.cors_origin_list)
cors_origins.update(
    {
        "https://finpulse-frontend.onrender.com",
        "https://finpulse-frontend-x1nw.onrender.com",
    }
)
cors_origins = {origin.rstrip("/") for origin in cors_origins}
app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(cors_origins),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


async def get_session() -> AsyncIterator[AsyncSession]:
    async with SessionLocal() as session:
        yield session


class ChatRequest(BaseModel):
    question: str = Field(min_length=2, max_length=2000)


class ChatResponse(BaseModel):
    route: str
    final_answer: str
    sql_query: str = ""
    sql_result: list[dict] = Field(default_factory=list)
    sql_error: str = ""
    chart_spec: dict | None = None
    citations: list[dict] = Field(default_factory=list)


def _as_float(value: object) -> float:
    return round(float(value or 0), 2)


def _as_percent(value: float, base: float) -> float | None:
    return round(value / base * 100, 2) if base else None


def _format_money(value: float) -> str:
    return f"${value:,.0f}"


def _normalize_overview_filters(
    department: str | None,
    quarter: str | None,
) -> tuple[str | None, str | None]:
    normalized_department = department.strip() if department else None
    normalized_department = normalized_department or None
    normalized_quarter = quarter.strip().upper() if quarter else None
    normalized_quarter = normalized_quarter or None
    if normalized_quarter and normalized_quarter not in {"Q1", "Q2", "Q3", "Q4"}:
        raise HTTPException(status_code=422, detail="quarter must be Q1, Q2, Q3, or Q4.")
    return normalized_department, normalized_quarter


@app.get("/health")
async def health():
    return {"status": "ok", "service": "finpulse-ai"}


@app.get("/api/overview")
async def overview(
    department: str | None = None,
    quarter: str | None = None,
    session: AsyncSession = Depends(get_session),
):
    department, quarter = _normalize_overview_filters(department, quarter)
    budget_conditions = []
    expense_conditions = []
    query_params = {}
    if department is not None:
        budget_conditions.append("department = :department")
        expense_conditions.append("department = :department")
        query_params["department"] = department
    if quarter is not None:
        budget_conditions.append("quarter = :quarter")
        expense_conditions.append(
            "('Q' || EXTRACT(QUARTER FROM expense_date)::int) = :quarter"
        )
        query_params["quarter"] = quarter
    budget_where = (
        f"WHERE {' AND '.join(budget_conditions)}" if budget_conditions else ""
    )
    expense_where = (
        f"WHERE {' AND '.join(expense_conditions)}" if expense_conditions else ""
    )
    period_result = await session.execute(
        text(
            f"""
            WITH budget_by_period AS (
                SELECT department, quarter::text AS quarter, SUM(allocated_amount) AS total_budget
                FROM budgets
                {budget_where}
                GROUP BY department, quarter
            ),
            expense_by_period AS (
                SELECT
                    department,
                    ('Q' || EXTRACT(QUARTER FROM expense_date)::int) AS quarter,
                    SUM(amount) AS total_spend,
                    COUNT(*) AS transaction_count
                FROM expenses
                {expense_where}
                GROUP BY department, ('Q' || EXTRACT(QUARTER FROM expense_date)::int)
            )
            SELECT
                COALESCE(b.department, e.department) AS department,
                COALESCE(b.quarter, e.quarter) AS quarter,
                COALESCE(b.total_budget, 0) AS allocated_amount,
                COALESCE(e.total_spend, 0) AS total_spend,
                COALESCE(e.transaction_count, 0) AS transaction_count
            FROM budget_by_period AS b
            FULL OUTER JOIN expense_by_period AS e
              ON b.department = e.department AND b.quarter = e.quarter
            ORDER BY 1, 2
            """
        ),
        query_params,
    )
    rows = []
    department_totals: dict[str, dict[str, float | int | str]] = {}
    quarter_totals: dict[str, dict[str, float | int | str]] = {}

    for record in period_result.mappings():
        row_department = str(record["department"])
        row_quarter = str(record["quarter"])
        allocated_amount = _as_float(record["allocated_amount"])
        total_spend = _as_float(record["total_spend"])
        transaction_count = int(record["transaction_count"] or 0)
        variance_amount = round(total_spend - allocated_amount, 2)
        rows.append(
            {
                "department": row_department,
                "quarter": row_quarter,
                "allocated_amount": allocated_amount,
                "total_spend": total_spend,
                "variance_amount": variance_amount,
                "variance_pct": _as_percent(variance_amount, allocated_amount),
                "transaction_count": transaction_count,
            }
        )

        department_total = department_totals.setdefault(
            row_department,
            {
                "department": row_department,
                "total_budget": 0.0,
                "total_spend": 0.0,
                "transaction_count": 0,
            },
        )
        department_total["total_budget"] = round(
            float(department_total["total_budget"]) + allocated_amount, 2
        )
        department_total["total_spend"] = round(
            float(department_total["total_spend"]) + total_spend, 2
        )
        department_total["transaction_count"] = (
            int(department_total["transaction_count"]) + transaction_count
        )

        quarter_total = quarter_totals.setdefault(
            row_quarter,
            {
                "quarter": row_quarter,
                "total_budget": 0.0,
                "total_spend": 0.0,
                "transaction_count": 0,
            },
        )
        quarter_total["total_budget"] = round(
            float(quarter_total["total_budget"]) + allocated_amount, 2
        )
        quarter_total["total_spend"] = round(
            float(quarter_total["total_spend"]) + total_spend, 2
        )
        quarter_total["transaction_count"] = (
            int(quarter_total["transaction_count"]) + transaction_count
        )

    department_breakdown = []
    for item in department_totals.values():
        total_budget = float(item["total_budget"])
        total_spend = float(item["total_spend"])
        variance_amount = round(total_spend - total_budget, 2)
        department_breakdown.append(
            {
                **item,
                "variance_amount": variance_amount,
                "variance_pct": _as_percent(variance_amount, total_budget),
            }
        )
    department_breakdown.sort(key=lambda item: str(item["department"]).casefold())

    quarterly_trend = []
    for item in quarter_totals.values():
        total_budget = float(item["total_budget"])
        total_spend = float(item["total_spend"])
        variance_amount = round(total_spend - total_budget, 2)
        quarterly_trend.append(
            {
                **item,
                "variance_amount": variance_amount,
                "variance_pct": _as_percent(variance_amount, total_budget),
            }
        )
    quarterly_trend.sort(key=lambda item: str(item["quarter"]))

    total_budget = round(sum(float(item["allocated_amount"]) for item in rows), 2)
    total_spend = round(sum(float(item["total_spend"]) for item in rows), 2)
    variance_amount = round(total_spend - total_budget, 2)
    transaction_count = sum(int(item["transaction_count"]) for item in rows)

    filter_result = await session.execute(
        text(
            """
            SELECT department FROM (
                SELECT department FROM budgets
                UNION
                SELECT department FROM expenses
            ) AS available_departments
            ORDER BY department
            """
        )
    )
    departments = [str(record[0]) for record in filter_result]
    quarter_result = await session.execute(
        text(
            """
            SELECT quarter FROM (
                SELECT quarter FROM budgets
                UNION
                SELECT ('Q' || EXTRACT(QUARTER FROM expense_date)::int) AS quarter
                FROM expenses
            ) AS available_quarters
            ORDER BY quarter
            """
        )
    )
    quarters = [str(record[0]) for record in quarter_result]
    policy_doc_count = await session.scalar(
        select(func.count(func.distinct(DocumentChunk.doc_name)))
    )

    return {
        "total_budget": total_budget,
        "total_spend": total_spend,
        "variance_amount": variance_amount,
        "variance_pct": _as_percent(variance_amount, total_budget),
        "transaction_count": transaction_count,
        "policy_doc_count": int(policy_doc_count or 0),
        "department_breakdown": department_breakdown,
        "quarterly_trend": quarterly_trend,
        "chart_data": quarterly_trend,
        "chart_spec": {
            "type": "bar",
            "title": "Quarterly spend",
            "xKey": "quarter",
            "yKey": "total_spend",
            "data": quarterly_trend,
        },
        "rows": rows,
        "departments": departments,
        "quarters": quarters,
    }


@app.get("/api/anomalies")
async def anomalies(session: AsyncSession = Depends(get_session)):
    anomalies_result: list[dict[str, str]] = []
    budget_result = await session.execute(
        text(
            """
            WITH budget_by_period AS (
                SELECT department, quarter::text AS quarter, SUM(allocated_amount) AS allocated_amount
                FROM budgets
                GROUP BY department, quarter
            ),
            expense_by_period AS (
                SELECT
                    department,
                    ('Q' || EXTRACT(QUARTER FROM expense_date)::int) AS quarter,
                    SUM(amount) AS total_spend
                FROM expenses
                GROUP BY department, ('Q' || EXTRACT(QUARTER FROM expense_date)::int)
            )
            SELECT
                b.department,
                b.quarter,
                b.allocated_amount,
                e.total_spend
            FROM budget_by_period AS b
            JOIN expense_by_period AS e
              ON e.department = b.department AND e.quarter = b.quarter
            WHERE e.total_spend > b.allocated_amount
            ORDER BY e.total_spend - b.allocated_amount DESC
            """
        )
    )
    for record in budget_result.mappings():
        allocated = _as_float(record["allocated_amount"])
        spend = _as_float(record["total_spend"])
        overrun = round(spend - allocated, 2)
        overrun_pct = _as_percent(overrun, allocated) or 0.0
        department = str(record["department"])
        quarter = str(record["quarter"])
        anomalies_result.append(
            {
                "id": f"budget-overrun-{department}-{quarter}",
                "severity": "critical" if overrun_pct > 20 else "warning",
                "title": f"{department} {quarter} budget overrun",
                "metric": _format_money(overrun),
                "summary": (
                    f"Spend of {_format_money(spend)} exceeded the "
                    f"{_format_money(allocated)} allocation by {overrun_pct:.1f}%."
                ),
                "suggested_prompt": (
                    f"Why did {quarter} {department} exceed budget, and did any "
                    "expenses require policy approval?"
                ),
            }
        )

    vendor_result = await session.execute(
        text(
            """
            SELECT
                department,
                vendor_name,
                ('Q' || EXTRACT(QUARTER FROM expense_date)::int) AS quarter,
                MAX(amount) AS actual_amount,
                COUNT(*) AS expense_count
            FROM expenses
            WHERE amount > :approval_threshold
            GROUP BY
                department,
                vendor_name,
                ('Q' || EXTRACT(QUARTER FROM expense_date)::int)
            ORDER BY MAX(amount) DESC, department, vendor_name, quarter
            """
        ),
        {"approval_threshold": CFO_APPROVAL_THRESHOLD},
    )
    for record in vendor_result.mappings():
        amount = _as_float(record["actual_amount"])
        amount_over_threshold = round(amount - CFO_APPROVAL_THRESHOLD, 2)
        vendor_name = str(record["vendor_name"])
        department = str(record["department"])
        quarter = str(record["quarter"])
        expense_count = int(record["expense_count"])
        expense_description = (
            f"Largest of {expense_count} qualifying expenses"
            if expense_count > 1
            else "Single expense"
        )
        anomalies_result.append(
            {
                "id": f"vendor-approval-{vendor_name}-{department}-{quarter}",
                "severity": "critical",
                "title": f"{vendor_name} — {quarter} {department}",
                "metric": _format_money(amount),
                "summary": (
                    f"{expense_description} of {_format_money(amount)} exceeds "
                    f"the {_format_money(CFO_APPROVAL_THRESHOLD)} CFO sign-off "
                    f"policy by {_format_money(amount_over_threshold)}. "
                    "Approval status is not recorded in the expenses table."
                ),
                "suggested_prompt": (
                    f"Analyze vendor_name '{vendor_name}' expense of "
                    f"{_format_money(amount)} in department '{department}' during "
                    f"{quarter} and check policy compliance."
                ),
            }
        )

    spend_result = await session.execute(
        text(
            """
            SELECT
                department,
                ('Q' || EXTRACT(QUARTER FROM expense_date)::int) AS quarter,
                SUM(amount) AS total_spend
            FROM expenses
            GROUP BY department, ('Q' || EXTRACT(QUARTER FROM expense_date)::int)
            ORDER BY department, quarter
            """
        )
    )
    spend_by_department: dict[str, dict[str, float]] = {}
    for record in spend_result.mappings():
        department = str(record["department"])
        spend_by_department.setdefault(department, {})[str(record["quarter"])] = _as_float(
            record["total_spend"]
        )

    for department, quarter_spend in spend_by_department.items():
        for quarter_number in range(2, 5):
            previous_quarter = f"Q{quarter_number - 1}"
            quarter = f"Q{quarter_number}"
            previous_spend = quarter_spend.get(previous_quarter)
            current_spend = quarter_spend.get(quarter)
            if previous_spend is None or current_spend is None or previous_spend <= 0:
                continue
            change_pct = (current_spend - previous_spend) / previous_spend * 100
            if change_pct <= QOQ_SPEND_SPIKE_THRESHOLD_PCT:
                continue
            anomalies_result.append(
                {
                    "id": f"spend-spike-{department}-{quarter}",
                    "severity": "critical" if change_pct > 50 else "warning",
                    "title": f"{department} spend spike in {quarter}",
                    "metric": f"+{change_pct:.1f}% QoQ",
                    "summary": (
                        f"Spend increased from {_format_money(previous_spend)} in "
                        f"{previous_quarter} to {_format_money(current_spend)} in "
                        f"{quarter}, exceeding the "
                        f"{QOQ_SPEND_SPIKE_THRESHOLD_PCT}% review threshold."
                    ),
                    "suggested_prompt": (
                        f"What drove the {quarter} spend spike for {department}, "
                        "and does policy require review?"
                    ),
                }
            )

    anomalies_result.sort(
        key=lambda item: (item["severity"] != "critical", item["title"].casefold())
    )
    return {"anomalies": anomalies_result}


@app.get("/api/policies")
async def policies(session: AsyncSession = Depends(get_session)):
    policy_groups = await session.execute(
        text(
            """
            SELECT
                doc_name,
                COUNT(*) AS chunk_count,
                COUNT(DISTINCT page_number) AS page_count,
                MIN(id) AS preview_chunk_id
            FROM document_chunks
            GROUP BY doc_name
            ORDER BY doc_name
            """
        )
    )
    records = list(policy_groups.mappings())
    preview_ids = [record["preview_chunk_id"] for record in records]
    previews = {}
    if preview_ids:
        preview_result = await session.execute(
            select(DocumentChunk.id, DocumentChunk.content).where(
                DocumentChunk.id.in_(preview_ids)
            )
        )
        previews = {
            record.id: record.content[:240].strip()
            for record in preview_result
        }

    indexed_policies = [
        {
            "filename": str(record["doc_name"]),
            "doc_name": str(record["doc_name"]),
            "page_count": int(record["page_count"]),
            "chunk_count": int(record["chunk_count"]),
            "preview": previews.get(record["preview_chunk_id"], ""),
            "summary": previews.get(record["preview_chunk_id"], ""),
        }
        for record in records
    ]
    return {"policies": indexed_policies}


@app.get("/schema")
async def schema():
    return {
        "tables": {
            "budgets": ["id", "department", "quarter", "allocated_amount"],
            "expenses": ["id", "department", "vendor_name", "category", "amount", "expense_date", "notes"],
            "document_chunks": ["id", "doc_name", "page_number", "content", "embedding"],
        }
    }


@app.post("/upload")
async def upload_pdf(
    file: UploadFile = File(...),
    session: AsyncSession = Depends(get_session),
):
    uploaded_name = Path((file.filename or "").replace("\\", "/")).name
    if not uploaded_name or not uploaded_name.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are accepted.")
    pdf_dir = Path(settings.pdf_storage_dir)
    pdf_dir.mkdir(parents=True, exist_ok=True)
    upload_dir = Path(tempfile.mkdtemp(prefix="upload-", dir=pdf_dir))
    destination = upload_dir / uploaded_name
    total_bytes = 0
    try:
        with destination.open("wb") as target:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > 25 * 1024 * 1024:
                    raise HTTPException(status_code=413, detail="PDF exceeds 25 MB.")
                target.write(chunk)
        if total_bytes == 0:
            raise HTTPException(status_code=400, detail="The uploaded PDF is empty.")
        chunk_count = await ingest_pdf(
            session,
            destination,
            use_dense_embeddings=settings.rag_dense_enabled,
        )
        return {"filename": uploaded_name, "chunks": chunk_count}
    except HTTPException:
        raise
    except Exception as exc:
        await session.rollback()
        logger.exception("PDF ingestion failed for %s", uploaded_name)
        raise HTTPException(status_code=500, detail="PDF could not be indexed.") from exc
    finally:
        await file.close()
        shutil.rmtree(upload_dir, ignore_errors=True)


@app.post("/chat")
async def chat(
    request: ChatRequest,
    session: AsyncSession = Depends(get_session),
):
    started = time.perf_counter()

    async def event_stream():
        try:
            yield "event: status\ndata: " + json.dumps({"message": "Analyzing question..."}) + "\n\n"
            state = await run_agent(request.question, session)
            elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
            response = ChatResponse(
                route=state.get("route", "sql"),
                final_answer=state.get("final_answer", ""),
                sql_query=state.get("sql_query", ""),
                sql_result=state.get("sql_result", []),
                sql_error=state.get("sql_error", ""),
                chart_spec=state.get("chart_spec"),
                citations=state.get("citations", []),
            )
            payload = response.model_dump()
            payload["latency_ms"] = elapsed_ms
            yield "event: answer\ndata: " + json.dumps(payload, default=str) + "\n\n"
        finally:
            elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
            print(f"[timing] chat_total_ms={elapsed_ms:.2f}", flush=True)

    return StreamingResponse(event_stream(), media_type="text/event-stream")
