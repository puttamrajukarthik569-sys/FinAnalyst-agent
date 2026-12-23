from typing import Any, Literal, TypedDict


class AgentState(TypedDict, total=False):
    question: str
    route: Literal["sql", "rag", "both"]
    sql_query: str
    sql_result: list[dict[str, Any]]
    sql_error: str
    rag_context: list[dict[str, Any]]
    rag_error: str
    chart_spec: dict[str, Any] | None
    final_answer: str
    citations: list[dict[str, Any]]
