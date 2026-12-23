import re
from dataclasses import dataclass


FORBIDDEN_TOKENS = (
    "drop",
    "delete",
    "update",
    "insert",
    "alter",
    "truncate",
    "create",
    "replace",
    "grant",
    "revoke",
    "call",
    "copy",
    "merge",
    "execute",
)


@dataclass(frozen=True)
class SQLValidation:
    valid: bool
    error: str | None = None
    query: str | None = None


def validate_readonly_select(sql: str) -> SQLValidation:
    if not isinstance(sql, str):
        return SQLValidation(False, "SQL must be a string.")
    query = sql.strip()
    if not query:
        return SQLValidation(False, "SQL query is empty.")
    if ";" in query:
        return SQLValidation(False, "Multi-statements and semicolons are not allowed.")
    if re.search(r"/\*|\*/|--", query):
        return SQLValidation(False, "SQL comments are not allowed.")
    if not re.match(r"(?is)^(?:select|with)\b", query):
        return SQLValidation(False, "Only a single SELECT statement is allowed.")
    for token in FORBIDDEN_TOKENS:
        if re.search(rf"\b{token}\b", query, flags=re.IGNORECASE):
            return SQLValidation(False, f"Forbidden SQL keyword detected: {token.upper()}.")
    return SQLValidation(True, query=query)
