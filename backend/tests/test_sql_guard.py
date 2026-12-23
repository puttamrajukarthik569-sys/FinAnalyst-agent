import pytest

from app.agent.sql_guard import validate_readonly_select


@pytest.mark.parametrize(
    "query",
    [
        "DROP TABLE expenses",
        "DELETE FROM expenses",
        "UPDATE budgets SET allocated_amount = 1",
        "INSERT INTO expenses(department, amount) VALUES ('HR', 10)",
        "ALTER TABLE expenses ADD COLUMN test TEXT",
        "TRUNCATE TABLE expenses",
        "SELECT * FROM budgets; DROP TABLE expenses",
        "CREATE TABLE test(id integer)",
    ],
)
def test_unsafe_sql_is_blocked(query: str):
    validation = validate_readonly_select(query)
    assert not validation.valid
    assert validation.error


@pytest.mark.parametrize(
    "query",
    [
        "SELECT department, SUM(amount) FROM expenses GROUP BY department",
        "SELECT * FROM budgets WHERE quarter = 'Q3'",
        "WITH q AS (SELECT 1 AS value) SELECT * FROM q",
        "SELECT vendor_name, amount FROM expenses ORDER BY amount DESC LIMIT 10",
    ],
)
def test_valid_select_queries_pass(query: str):
    validation = validate_readonly_select(query)
    assert validation.valid
    assert validation.query == query
