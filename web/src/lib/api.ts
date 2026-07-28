import type { BoardDetail, BoardSummary } from './types'

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  return res.json() as Promise<T>
}

export async function fetchBoards(): Promise<BoardSummary[]> {
  const data = await getJson<{ boards: BoardSummary[] }>('/api/boards')
  return data.boards
}

export function fetchBoard(slug: string): Promise<BoardDetail> {
  return getJson<BoardDetail>(`/api/boards/${slug}`)
}
