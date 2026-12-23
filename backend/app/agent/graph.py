import asyncio
import json
import time
from decimal import Decimal
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.graph import END, StateGraph
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.agent.state import AgentState
from app.agent.tools import (
    hybrid_rag_tool,
    safe_sql_tool,
)
from app.config import get_settings


ANALYST_SYSTEM_PROMPT = """
You are FinPulse AI, an investor-facing financial analyst.
Keep the complete answer under 120 words. Use exactly three short bullet points:
- **Bottom Line:** the direct answer.
- **Key Numbers:** only the most relevant figures from SQL results.
- **Policy Check:** what the retrieved policy says, with [document p.page] citations.
Be factual and concise. Do not write paragraphs, generic risk discussions, or
sections titled "Conclusion" or "Risk". Do not infer missing data or policy.
If a section has no supporting evidence, state that briefly.
If SQL execution failed, say the financial results could not be determined; do not
describe the data as having no matching records.
When SQL fails, include a short guardrail-rejection or database-execution reason
in the Key Numbers bullet.
""".strip()


def get_llm():
    settings = get_settings()
    provider = settings.llm_provider.lower()
    if provider == "groq" and settings.groq_api_key:
        from langchain_groq import ChatGroq

        kwargs: dict[str, Any] = {
            "api_key": settings.groq_api_key,
            "model": settings.llm_model,
            "temperature": settings.llm_temperature,
        }
        if settings.llm_model.lower().startswith("openai/gpt-oss-"):
            kwargs["reasoning_effort"] = "low"
        return ChatGroq(**kwargs)
    if provider == "openai" and settings.openai_api_key:
        from langchain_openai import ChatOpenAI
        kwargs = {
            "api_key": settings.openai_api_key,
            "model": settings.llm_model,
            "temperature": settings.llm_temperature,
        }
        if settings.llm_base_url:
            kwargs["base_url"] = settings.llm_base_url
        return ChatOpenAI(**kwargs)
    if provider == "gemini" and settings.google_api_key:
        from langchain_google_genai import ChatGoogleGenerativeAI
        return ChatGoogleGenerativeAI(
            google_api_key=settings.google_api_key,
            model=settings.llm_model,
            temperature=settings.llm_temperature,
        )
    return None


async def route_node(state: AgentState) -> AgentState:
    started = time.perf_counter()
    question = state["question"].lower()
    policy_terms = (
        "policy", "approved", "approval", "cfo", "sign-off", "vendor", "violate",
        "spend", "budget", "spike", "variance", "overrun", "expense",
    )
    data_terms = (
        "q1", "q2", "q3", "q4", "quarter", "department", "budget",
        "expense", "spend", "vendor", "cost", "revenue", "total", "spike",
        "variance", "overrun",
    )
    policy_match = any(term in question for term in policy_terms)
    data_match = any(term in question for term in data_terms)
    if policy_match and data_match:
        route = "both"
    elif policy_match:
        route = "rag"
    else:
        route = "sql"
    print(f"[agent] route={route} question={state['question']!r}", flush=True)
    elapsed_ms = (time.perf_counter() - started) * 1000
    print(f"[timing] routing_ms={elapsed_ms:.2f}", flush=True)
    return {"route": route}


async def sql_node(state: AgentState, session: AsyncSession) -> AgentState:
    llm = get_llm()
    result = await safe_sql_tool(session, llm, state["question"])
    return {
        "sql_query": result.query,
        "sql_result": result.rows,
        "sql_error": result.error or "",
    }


async def rag_node(state: AgentState, session: AsyncSession) -> AgentState:
    context = await hybrid_rag_tool(session, state["question"])
    return {"rag_context": context, "citations": context}


def build_chart_spec(rows: list[dict[str, Any]]) -> dict[str, Any] | None:
    if not rows:
        return None
    normalized = []
    numeric_keys = []
    for row in rows:
        clean_row = {}
        for key, value in row.items():
            if isinstance(value, Decimal):
                value = float(value)
            clean_row[key] = value
        normalized.append(clean_row)
    if normalized:
        numeric_keys = [
            key for key, value in normalized[0].items()
            if isinstance(value, (int, float)) and not isinstance(value, bool)
        ]
    if len(normalized) < 1 or len(numeric_keys) < 1:
        return None
    x_key = next((key for key in normalized[0] if key not in numeric_keys), numeric_keys[0])
    y_key = numeric_keys[0]
    return {
        "type": "bar",
        "title": "Financial Analysis",
        "xKey": x_key,
        "yKey": y_key,
        "data": normalized,
    }


async def synthesizer_node(state: AgentState, session: AsyncSession) -> AgentState:
    started = time.perf_counter()
    try:
        return await _synthesize_node(state, session)
    finally:
        elapsed_ms = (time.perf_counter() - started) * 1000
        print(f"[timing] final_synthesis_ms={elapsed_ms:.2f}", flush=True)


async def _synthesize_node(state: AgentState, session: AsyncSession) -> AgentState:
    llm = get_llm()
    sql_rows = state.get("sql_result", [])
    rag_context = state.get("rag_context", [])
    sql_error = state.get("sql_error", "")
    rag_error = state.get("rag_error", "")

    if not sql_rows and not rag_context and (sql_error or rag_error):
        answer = (
            "- **Bottom Line:** Query results are unavailable.\n"
            f"- **Key Numbers:** {_sql_failure_reason(sql_error) if sql_error else 'No SQL figures are available.'}\n"
            f"- **Policy Check:** {'Policy retrieval failed.' if rag_error else 'No matching policy evidence was retrieved.'}"
        )
        return {
            "final_answer": answer,
            "chart_spec": None,
            "citations": [],
        }

    if not sql_rows and not rag_context:
        answer = (
            "No matching records or policy were found. Upload the relevant PDF "
            "or check the department/quarter name."
        )
        return {
            "final_answer": answer,
            "chart_spec": None,
            "citations": [],
        }

    sql_summary = json.dumps(sql_rows, default=str)[:8000]
    rag_summary = "\n\n".join(
        f"[{item['doc_name']} p.{item['page_number']}] {item['content']}"
        for item in rag_context
    )
    prompt = (
        f"Question: {state['question']}\n"
        f"SQL results: {sql_summary}\n"
        f"SQL execution error: {sql_error or 'None'}\n"
        f"RAG retrieval error: {rag_error or 'None'}\n"
        f"RAG context:\n{rag_summary or 'No policy context retrieved.'}\n"
    )
    if llm:
        try:
            response = await llm.ainvoke(
                [
                    SystemMessage(content=ANALYST_SYSTEM_PROMPT),
                    HumanMessage(content=prompt),
                ]
            )
            answer = response.content if hasattr(response, "content") else str(response)
        except Exception:
            answer = _fallback_answer(state)
    else:
        answer = _fallback_answer(state)
    if sql_error:
        answer = _include_sql_failure(answer, sql_error)
    answer = _limit_answer_words(answer)

    chart_spec = build_chart_spec(sql_rows)
    citations = [
        {
            "doc_name": item["doc_name"],
            "page_number": item["page_number"],
            "content": item["content"],
            "score": item["score"],
        }
        for item in rag_context
    ]
    return {
        "final_answer": answer,
        "chart_spec": chart_spec,
        "citations": citations,
    }


def _fallback_answer(state: AgentState) -> str:
    rows = state.get("sql_result", [])
    context = state.get("rag_context", [])
    sql_error = state.get("sql_error", "")
    rag_error = state.get("rag_error", "")
    if not rows and not context and (sql_error or rag_error):
        return (
            "- **Bottom Line:** Query results are unavailable.\n"
            f"- **Key Numbers:** {_sql_failure_reason(sql_error) if sql_error else 'No SQL figures are available.'}\n"
            f"- **Policy Check:** {'Policy retrieval failed.' if rag_error else 'No matching policy evidence was retrieved.'}"
        )
    if not rows and not context:
        return (
            "No matching records or policy were found. Upload the relevant PDF "
            "or check the department/quarter name."
        )

    if rows:
        bottom_line = "Financial records were found; see the figures below."
        key_numbers = json.dumps(rows[:3], default=str)
    elif sql_error:
        bottom_line = "Financial results could not be determined."
        key_numbers = _sql_failure_reason(sql_error)
    else:
        bottom_line = "No matching financial records were returned."
        key_numbers = "No SQL figures are available."

    if context:
        policy_check = " ".join(
            f"[{item['doc_name']} p.{item['page_number']}] {item['content'][:180]}"
            for item in context[:2]
        )
    else:
        policy_check = "Policy retrieval failed." if rag_error else "No matching policy evidence was retrieved."

    return (
        f"- **Bottom Line:** {bottom_line}\n"
        f"- **Key Numbers:** {key_numbers}\n"
        f"- **Policy Check:** {policy_check}"
    )


def _sql_failure_reason(error: str) -> str:
    if error.startswith("Guardrail rejection:"):
        detail = error.partition(":")[2].strip()
        return f"Guardrail rejection: {detail}"
    if error.startswith("Database execution error:"):
        return "Database execution error: the generated query could not run."
    if "generation error" in error.lower() or "llm" in error.lower():
        return "SQL generation error: a query could not be generated."
    return "SQL execution error: see backend logs for details."


def _include_sql_failure(answer: str, error: str) -> str:
    reason = _sql_failure_reason(error)
    if reason in answer:
        return answer
    marker = "- **Key Numbers:**"
    if marker in answer:
        return answer.replace(
            marker,
            f"{marker} {reason};",
            1,
        )
    return f"{answer.rstrip()}\n{marker} {reason}"


def _limit_answer_words(answer: str, limit: int = 119) -> str:
    words = answer.split()
    if len(words) <= limit:
        return answer
    return " ".join(words[:limit]).rstrip() + "…"


def build_agent_graph(session: AsyncSession):
    graph = StateGraph(AgentState)

    async def sql_wrapper(state: AgentState) -> AgentState:
        return await sql_node(state, session)

    async def rag_wrapper(state: AgentState) -> AgentState:
        return await rag_node(state, session)

    async def synthesizer_wrapper(state: AgentState) -> AgentState:
        return await synthesizer_node(state, session)

    graph.add_node("router", route_node)
    graph.add_node("sql_node", sql_wrapper)
    graph.add_node("rag_node", rag_wrapper)
    graph.add_node("both", _both_wrapper(session))
    graph.add_node("synthesizer", synthesizer_wrapper)

    graph.set_entry_point("router")
    graph.add_conditional_edges(
        "router",
        lambda state: state["route"],
        {
            "sql": "sql_node",
            "rag": "rag_node",
            "both": "both",
        },
    )
    graph.add_edge("sql_node", "synthesizer")
    graph.add_edge("rag_node", "synthesizer")
    graph.add_edge("both", "synthesizer")
    graph.add_edge("synthesizer", END)
    return graph.compile()


def _both_wrapper(session: AsyncSession):
    async def both_node(state: AgentState) -> AgentState:
        bind = session.bind
        if bind is None:
            raise RuntimeError("The agent session is not bound to a database engine.")
        rag_session_factory = async_sessionmaker(
            bind=bind,
            expire_on_commit=False,
        )
        async with rag_session_factory() as rag_session:
            sql_state, rag_state = await asyncio.gather(
                sql_node(state, session),
                rag_node(state, rag_session),
                return_exceptions=True,
            )
        merged = dict(state)
        if isinstance(sql_state, BaseException):
            if not isinstance(sql_state, Exception):
                raise sql_state
            print(f"[agent] SQL node failed: {sql_state}", flush=True)
            merged.update(
                {
                    "sql_query": "",
                    "sql_result": [],
                    "sql_error": f"SQL execution error: {sql_state}",
                }
            )
        else:
            merged.update(sql_state)
        if isinstance(rag_state, BaseException):
            if not isinstance(rag_state, Exception):
                raise rag_state
            print(f"[agent] RAG node failed: {rag_state}", flush=True)
            merged.update(
                {
                    "rag_context": [],
                    "rag_error": f"Policy retrieval error: {rag_state}",
                    "citations": [],
                }
            )
        else:
            merged.update(rag_state)
        return merged

    return both_node


async def run_agent(question: str, session: AsyncSession) -> AgentState:
    app = build_agent_graph(session)
    result = await app.ainvoke({"question": question})
    return result
