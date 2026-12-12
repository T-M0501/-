/** レベル lv から1つ上げる値段（小判・魂玉共通） */
export function levelCost(baseCost: number, growth: number, lv: number): number {
  return Math.ceil(baseCost * Math.pow(growth, lv));
}
