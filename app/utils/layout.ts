/** 右に調整の欄を置ける広さ。main.css の wide と揃える */
export const WIDE_QUERY = '(min-width: 48rem) and (min-height: 32rem)'

/** 下のシートの高さ(画面の高さに対する割合)。half は、上に3:2の写真が幅いっぱいで収まる高さ。tall でも、写真の変化が分かる大きさは残す */
export const SHEET_SIZES = { half: 0.46, tall: 0.64 } as const
export type SheetSize = keyof typeof SHEET_SIZES

/** シートのつまみを離した高さから、止まる位置を決める */
export const snapSheet = (ratio: number): SheetSize | 'closed' => {
  if (ratio < SHEET_SIZES.half * 0.65) return 'closed'
  return ratio < (SHEET_SIZES.half + SHEET_SIZES.tall) / 2 ? 'half' : 'tall'
}
