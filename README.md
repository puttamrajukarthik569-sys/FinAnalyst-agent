# FinPulse AI

FinPulse AI is an agentic financial analyst that combines strict text-to-SQL with hybrid PDF retrieval. It uses PostgreSQL and pgvector for financial records and document embeddings, LangGraph for routing and synthesis, and a React dashboard for live charts and citations.

## Architecture

```mermaid
flowchart LR
    U[React + Vite Dashboard] -->|SSE /chat| API[FastAPI]
    U -->|PDF upload| API
    API --> G[LangGraph Router]
    G -->|Financial data| SQL[Read-only SQL Tool]
    G -->|Policy/report| RAG[Hybrid RAG]
    G -->|Both| SQL
    G -->|Both| RAG
    SQL --> PG[(PostgreSQL + pgvector)]
    RAG --> PDF[PDF Chunks]
    RAG --> PG
    SQL --> S[Synthesizer + Chart Spec]
    RAG --> S
    S --> U
```

## Hybrid retrieval

1. Extract PDF text with `pypdf`, split overlapping chunks, and generate 384-dimensional embeddings with `all-MiniLM-L6-v2`.
2. Retrieve dense candidates by PostgreSQL pgvector cosine distance.
3. Retrieve sparse candidates with `rank-bm25`.
4. Merge both ranked lists with Reciprocal Rank Fusion (RRF).
5. Return document name, page number, content, and RRF score.

## Technology

- Python 3.11+, FastAPI, Pydantic v2, SQLAlchemy async, asyncpg
- PostgreSQL 16 with pgvector
- LangGraph and LangChain
- Groq `llama-3.3-70b-versatile`, configurable for OpenAI-compatible APIs or Gemini
- Sentence Transformers, pypdf, rank-bm25
- React, Vite, Tailwind CSS, Recharts, Lucide React

## Setup

### 1. Configure environment

Copy the template and provide credentials:

```powershell
cd finpulse-agent
Copy-Item .env.example .env
```

Set `GROQ_API_KEY` in `.env`. Never commit `.env`.

To use another provider, set:

- `LLM_PROVIDER=openai`, `OPENAI_API_KEY`, `LLM_MODEL`, and optionally `LLM_BASE_URL`
- `LLM_PROVIDER=gemini`, `GOOGLE_API_KEY`, and `LLM_MODEL`

### 2. Start with Docker

```powershell
docker compose up --build
```

Services:

- Frontend: http://localhost:5173
- Backend: http://localhost:8000
- API docs: http://localhost:8000/docs
- PostgreSQL: localhost:5432

Startup creates the pgvector extension, database tables, realistic 2026 seed records, the sample policy PDF, and RAG chunks.

### 3. Local backend development

```powershell
cd backend
python -m venv .venv
.\\.venv\\Scripts\\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Run PostgreSQL separately or through `docker compose up postgres`.

### 4. Local frontend development

```powershell
cd frontend
npm install
npm run dev
```

Set `VITE_API_URL` if the backend is not at `http://localhost:8000`.

## SQL safety

The SQL guard:

- Requires the statement to begin with `SELECT` or a read-only `WITH` query
- Rejects semicolons and comments
- Rejects DDL/DML keywords including `DROP`, `DELETE`, `UPDATE`, `INSERT`, `ALTER`, `TRUNCATE`, and `CREATE`
- Runs the generated statement only after validation
- Sends Postgres syntax errors back to the LLM once for a corrected retry

## Tests

```powershell
cd finpulse-agent
python -m pytest backend/tests/test_sql_guard.py -q
```

## Evaluation

From the backend directory:

```powershell
python -m app.eval.run_eval
```

The evaluator writes `eval_results.csv` with route, SQL validity, latency, and citation presence for 10 financial questions.

## Sample queries

- Why did Q3 Marketing exceed budget and did it violate policy?
- What caused the Q4 Engineering cloud infrastructure spike?
- Compare total expenses and budget by department.
- Did Apex Media require CFO sign-off?
- Which Marketing vendors had the highest spend?
- What policy governs a single vendor expense over $15,000?
