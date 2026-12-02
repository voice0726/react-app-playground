import type { QueryClient, QueryKey } from '@tanstack/react-query'

// invalidateQueries だけでは、データがまだ無い実行中の取得を取り消さずに共有する（query-core 5.108.4 の Query.fetch）。
// その取得は書き込み前の件数を読んでいることがあるので、先に取り消してから取り直す
export async function refetchAfterWrite(queryClient: QueryClient, queryKey: QueryKey): Promise<void> {
  await queryClient.cancelQueries({ queryKey })
  await queryClient.invalidateQueries({ queryKey })
}
