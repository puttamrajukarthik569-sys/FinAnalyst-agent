import asyncio
from pathlib import Path
from typing import Iterable

from pypdf import PdfReader
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import DocumentChunk
from app.rag.embeddings import get_embedding_model


def split_text(text: str, chunk_size: int = 1000, overlap: int = 160) -> Iterable[str]:
    text = " ".join(text.split())
    if not text:
        return
    start = 0
    while start < len(text):
        end = min(start + chunk_size, len(text))
        yield text[start:end]
        if end == len(text):
            break
        start = end - overlap


async def ingest_pdf(
    session: AsyncSession,
    pdf_path: str | Path,
    replace: bool = True,
    use_dense_embeddings: bool | None = None,
) -> int:
    path = Path(pdf_path)
    reader = PdfReader(str(path))
    dense_enabled = (
        get_settings().rag_dense_enabled
        if use_dense_embeddings is None
        else use_dense_embeddings
    )
    embedder = get_embedding_model() if dense_enabled else None

    if replace:
        await session.execute(delete(DocumentChunk).where(DocumentChunk.doc_name == path.name))

    records_added = 0
    pending_records = []
    extracted_characters = 0
    for page_number, page in enumerate(reader.pages, start=1):
        page_text = page.extract_text() or ""
        extracted_characters += len(page_text)
        if extracted_characters > 10 * 1024 * 1024:
            raise ValueError("PDF extracted text exceeds the 10 MB indexing limit.")
        batch = []
        for chunk_text in split_text(page_text):
            chunk_text = chunk_text.strip()
            if len(chunk_text) < 20:
                continue
            batch.append(chunk_text)
            if len(batch) < 32:
                continue
            embeddings = None
            if embedder is not None:
                embeddings = await asyncio.to_thread(
                    embedder.encode,
                    batch,
                    batch_size=16,
                    normalize_embeddings=True,
                    convert_to_numpy=True,
                    show_progress_bar=False,
                )
            pending_records.extend(
                DocumentChunk(
                    doc_name=path.name,
                    page_number=page_number,
                    content=chunk_text,
                    embedding=embeddings[index].tolist() if embeddings is not None else None,
                )
                for index, chunk_text in enumerate(batch)
            )
            records_added += len(batch)
            batch = []
            if len(pending_records) >= 256:
                session.add_all(pending_records)
                await session.flush()
                pending_records.clear()

        if batch:
            embeddings = None
            if embedder is not None:
                embeddings = await asyncio.to_thread(
                    embedder.encode,
                    batch,
                    batch_size=16,
                    normalize_embeddings=True,
                    convert_to_numpy=True,
                    show_progress_bar=False,
                )
            pending_records.extend(
                DocumentChunk(
                    doc_name=path.name,
                    page_number=page_number,
                    content=chunk_text,
                    embedding=embeddings[index].tolist() if embeddings is not None else None,
                )
                for index, chunk_text in enumerate(batch)
            )
            records_added += len(batch)

    if pending_records:
        session.add_all(pending_records)
        await session.flush()
    await session.commit()
    return records_added
