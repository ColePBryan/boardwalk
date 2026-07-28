from fastapi import APIRouter, HTTPException

from server.recipes import list_boards, load_catalog, load_recipe

router = APIRouter(prefix="/api")


@router.get("/boards")
async def boards():
    return {"boards": list_boards()}


@router.get("/boards/{slug}")
async def board_detail(slug: str):
    recipe = load_recipe(slug)
    if recipe is None:
        raise HTTPException(status_code=404, detail="board not found")
    return {"slug": slug, "recipe": recipe, "catalog": load_catalog()}
