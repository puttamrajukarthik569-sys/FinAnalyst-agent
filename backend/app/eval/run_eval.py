import asyncio
import csv
import time
from pathlib import Path

from app.agent.graph import run_agent
from app.agent.sql_guard import validate_readonly_select
from app.db.database import SessionLocal


TEST_QUESTIONS = [
    "What is the total expense for each department?",
    "Which Marketing vendors had the highest spend?",
    "Why did Q3 Marketing exceed budget?",
    "Did Apex Media violate the vendor policy?",
    "What was the Q4 Engineering cloud infrastructure spike?",
    "How much did Engineering spend on CloudScale?",
    "Compare quarterly budgets for Operations.",
    "What policy applies to a vendor expense over $15,000?",
    "What are the HR recruiting expenses?",
    "Which quarter had the highest Marketing spend?",
]


async def run_eval() -> None:
    output = Path("eval_results.csv")
    with output.open("w", newline="", encoding="utf-8") as csv_file:
        writer = csv.writer(csv_file)
        writer.writerow(["question", "route", "sql_valid", "latency_ms", "citation_present"])
        async with SessionLocal() as session:
            for question in TEST_QUESTIONS:
                started = time.perf_counter()
                state = await run_agent(question, session)
                elapsed = round((time.perf_counter() - started) * 1000, 2)
                sql_query = state.get("sql_query", "")
                sql_valid = bool(sql_query and validate_readonly_select(sql_query).valid)
                writer.writerow([
                    question,
                    state.get("route", ""),
                    sql_valid,
                    elapsed,
                    bool(state.get("citations")),
                ])
    print(f"Evaluation results written to {output.resolve()}")


if __name__ == "__main__":
    asyncio.run(run_eval())
