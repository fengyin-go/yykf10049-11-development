/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  metrics: string[]
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

export type ActionResult = {
  ok: boolean
  message: string
}

/** 影像使用联：绘图人按授权领用照片的裁剪副本，并承载素描确认结果。 */
export type UsageSlip = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  /** 绑定的原照片编号 */
  照片编号: string
  /** 实际获准裁剪范围，落盘时固定，不随授权变更而漂移 */
  裁剪范围: string
  授权人: string
  领用人: string
  申请状态: string
  /** 素描确认结果回写的状态：待核 / 已确认 / 已退回 */
  素描状态: string
  退回说明: string
  /** 关联的地质素描编号 */
  素描编号: string
}

export type CropGrant = {
  id: number
  pending: boolean
  abnormal: boolean
  照片编号: string
  裁剪范围: string
  授权人: string
  领用人: string
  status: string
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}
