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

## Deployment

- **Live App (Frontend):** https://finpulse-frontend-x1nw.onrender.com
- **API Base URL (Backend):** https://finpulse-backend-pghf.onrender.com
- **Database:** PostgreSQL (`finpulse-db` on Render)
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

For local development, create `frontend/.env.local` with `VITE_API_URL=http://localhost:8000`. Vite reads this value at build/start time; it is not a runtime setting in a prebuilt static site.

## Render deployment

Deploy the existing services separately:

### `finpulse-db`

- Use a PostgreSQL database with the `vector` extension available.
- Copy its **Internal Database URL** into the backend's `DATABASE_URL` when the backend is in the same Render region. The backend accepts Render `postgres://` / `postgresql://` URLs and translates `sslmode` for asyncpg.

### `FinPulse-backend`

- Deploy as a Docker web service with the repository root directory set to `backend`.
- The Dockerfile starts Uvicorn on `0.0.0.0:$PORT` (falling back to port 8000).
- Set `DATABASE_URL` to the `finpulse-db` internal URL.
- Set `GROQ_API_KEY` and, if needed, `LLM_PROVIDER`, `LLM_MODEL`, `LLM_TEMPERATURE`, and `LLM_BASE_URL`.
- Set `CORS_ORIGINS` to a comma-separated list containing the deployed frontend origin, for example `https://finpulse-frontend-x1nw.onrender.com`. The known frontend origins and local development origins are also allowed by default.
- For a 512 MB instance, set `RAG_DENSE_ENABLED=false` and `RAG_CORPUS_MAX_CHUNKS=5000`. This keeps startup and PDF ingestion from loading PyTorch/Sentence Transformers and uses the sparse BM25 retrieval path. Set `RAG_DENSE_ENABLED=true` only on an instance with enough memory for the embedding model; dense pgvector retrieval remains available when enabled.
- `PDF_STORAGE_DIR` defaults to `/app/data/pdfs`. Uploaded files are processed from a temporary directory and removed after indexing; extracted chunks are stored in Postgres, so the service's ephemeral filesystem is not used as the durable document store.
- On startup, the backend creates tables, seeds budgets and expenses only when those tables are empty, and indexes the sample policy PDF if it is not already indexed. Startup logs seed/indexing errors instead of hiding them.

### `finpulse-frontend`

- Deploy as a Render Static Site with root directory `frontend`.
- Build command: `npm install && npm run build`
- Publish directory: `dist`
- Set `VITE_API_URL=https://finpulse-backend-pghf.onrender.com` (no trailing slash). Vite embeds this value into the static bundle at build time, so save the variable and trigger a new deploy after changing it.
- If deploying the frontend from its Dockerfile instead, provide `VITE_API_URL` as a Docker build argument.

### Verify after deployment

- Open `https://finpulse-backend-pghf.onrender.com/health`; expect `{"status":"ok","service":"finpulse-ai"}`.
- Open the backend's `/api/overview`, `/api/anomalies`, and `/api/policies` routes and confirm they return JSON.
- Upload a small PDF from the frontend and check the backend logs for ingestion errors and a successful chunk count.
- In the browser Network panel, confirm frontend calls use the backend hostname rather than `localhost`, and check for CORS or database errors in the backend logs.
- If Render changes the frontend hostname, add that exact origin to `CORS_ORIGINS`, then redeploy the backend.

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
