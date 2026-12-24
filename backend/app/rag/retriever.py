import asyncio
from typing import Any

from rank_bm25 import BM25Okapi
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import DocumentChunk
from app.rag.embeddings import get_embedding_model


def reciprocal_rank_fusion(
    dense_ids: list[int],
    sparse_ids: list[int],
    rrf_k: int = 60,
) -> list[tuple[int, float]]:
    scores: dict[int, float] = {}
    for rank, chunk_id in enumerate(dense_ids, start=1):
        scores[chunk_id] = scores.get(chunk_id, 0.0) + 1.0 / (rrf_k + rank)
    for rank, chunk_id in enumerate(sparse_ids, start=1):
        scores[chunk_id] = scores.get(chunk_id, 0.0) + 1.0 / (rrf_k + rank)
    return sorted(scores.items(), key=lambda item: item[1], reverse=True)


async def hybrid_retrieve(
    session: AsyncSession,
    question: str,
    top_k: int | None = None,
) -> list[dict[str, Any]]:
    settings = get_settings()
    top_k = top_k or settings.rag_top_k
    result = await session.execute(
        select(DocumentChunk)
        .order_by(DocumentChunk.id.desc())
        .limit(settings.rag_corpus_max_chunks)
    )
    chunks = list(result.scalars().all())
    if not chunks:
        return []

    dense_chunks = []
    if settings.rag_dense_enabled and any(chunk.embedding is not None for chunk in chunks):
        embedder = get_embedding_model()
        query_vector = await asyncio.to_thread(
            embedder.encode,
            question,
            normalize_embeddings=True,
        )
        query_embedding = query_vector.tolist()
        distance = DocumentChunk.embedding.cosine_distance(query_embedding)
        dense_result = await session.execute(
            select(DocumentChunk)
            .where(DocumentChunk.embedding.is_not(None))
            .order_by(distance)
            .limit(top_k)
        )
        dense_chunks = list(dense_result.scalars().all())

    tokenized_corpus = [chunk.content.lower().split() for chunk in chunks]
    bm25 = BM25Okapi(tokenized_corpus)
    sparse_scores = bm25.get_scores(question.lower().split())
    sparse_ranked = sorted(
        range(len(chunks)),
        key=lambda index: sparse_scores[index],
        reverse=True,
    )[:top_k]
    sparse_chunks = [chunks[index] for index in sparse_ranked]

    fused = reciprocal_rank_fusion(
        [chunk.id for chunk in dense_chunks],
        [chunk.id for chunk in sparse_chunks],
    )
    by_id = {chunk.id: chunk for chunk in chunks}
    return [
        {
            "doc_name": by_id[chunk_id].doc_name,
            "page_number": by_id[chunk_id].page_number,
            "content": by_id[chunk_id].content,
            "score": round(score, 6),
        }
        for chunk_id, score in fused[:top_k]
    ]
