"""Drone photo upload: lodging segmentation of one photo per request (raw image body, no multipart)."""
from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

from backend.app.services.lodging_segmentation import UnreadableImage, analyse, analyse_sample

router = APIRouter(prefix='/api/drone', tags=['Drone'])
MAX_BODY = 30 * 1024 * 1024     # Cloud Run caps a request at 32 MiB


@router.post('/lodging')
async def lodging(request: Request) -> dict:
    if int(request.headers.get('content-length') or 0) > MAX_BODY:
        raise HTTPException(413, detail={'error_code': 'PHOTO_TOO_LARGE', 'message': 'Photo must be under 30 MB'})
    data = await request.body()
    if not data or len(data) > MAX_BODY:
        raise HTTPException(413 if data else 400, detail={'error_code': 'PHOTO_SIZE', 'message': 'Empty or too large'})
    try:
        return await run_in_threadpool(analyse, data)
    except UnreadableImage as exc:
        raise HTTPException(415, detail={'error_code': 'PHOTO_UNREADABLE', 'message': str(exc)}) from exc


@router.get('/lodging/sample')
async def lodging_sample() -> dict:
    return await run_in_threadpool(analyse_sample)
