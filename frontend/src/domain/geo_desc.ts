import type { ActionResult, EntryRow } from '@/data/types'

export const MODULE = 'geo_desc'
export const ENTITY = '地质素描'
export const NAME = '地质素描'
export const OPERATION_TERM = "素描确认"
export const FIELDS = ["素描编号", "素描对象", "岩石类型", "构造特征", "负责人", "附注", "照片编号", "裁剪范围", "授权人", "使用联编号"]
export const REQUIRED_FIELDS = ["素描编号", "素描对象", "岩石类型"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"素描确认": "已确认", "提交确认": "待确认", "撤回记录": "已撤回", "素描撤销确认": "已撤回"}

function same(a: unknown, b: unknown): boolean {
  return String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase()
}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 素描确认由影像使用联提交并回写待办；确认过的素描保留当时允许的范围与签发人。
 *  素描页只承接确认，撤回确认必须从影像使用联发起，避免绕过授权。 */
export function customAction(
  action: string,
  row: EntryRow,
  ctx: { list: (key: string) => EntryRow[]; save: (key: string, rows: EntryRow[]) => void },
): ActionResult | null {
  if (action === '素描撤销确认') {
    return {
      ok: false,
      message: '素描确认只能从影像使用联按授权变更撤销，素描页保留确认过的范围与签发人可查',
    }
  }
  if (action !== '素描确认' || !String(row.使用联编号 ?? '').trim()) {
    return null
  }
  const usageId = String(row.使用联编号).trim()
  const usage = ctx.list('photo_usage').find((item) => String(item.id) === usageId)
  if (!usage) {
    return { ok: false, message: `没有找到使用联 #${usageId}` }
  }
  if (usage.status !== '待确认') {
    return { ok: false, message: '该使用联不在待核状态，需先按当前获准范围重新领用' }
  }
  // 范围以使用联落盘时的获准范围为准，并校验授权此刻仍生效。
  const grant = ctx
    .list('photo_grant')
    .find(
      (item) =>
        item.status === '已生效' &&
        same(item.照片编号, usage.照片编号) &&
        same(item.裁剪范围, usage.裁剪范围) &&
        same(item.领用人, usage.领用人),
    )
  if (!grant) {
    return { ok: false, message: `照片 ${String(usage.照片编号)} 的范围 ${String(usage.裁剪范围)} 已撤权，不能采纳` }
  }
  const authorizer = String(grant.授权人 ?? usage.授权人 ?? '')
  ctx.save(
    'geo_desc',
    ctx.list('geo_desc').map((geo) =>
      Number(geo.id) === Number(row.id)
        ? {
            ...geo,
            照片编号: String(usage.照片编号),
            裁剪范围: String(usage.裁剪范围),
            授权人: authorizer,
            使用联编号: usageId,
            status: '已确认',
            pending: false,
            abnormal: false,
          }
        : geo,
    ),
  )
  ctx.save(
    'photo_usage',
    ctx.list('photo_usage').map((item) =>
      Number(item.id) === Number(usage.id)
        ? {
            ...item,
            status: '已确认',
            pending: false,
            abnormal: false,
            申请状态: '完成',
            素描状态: '已确认',
            承办人: '审核人',
            授权人: authorizer,
          }
        : item,
    ),
  )
  ctx.save(
    'photo',
    ctx.list('photo').map((photo) =>
      same(photo.照片编号, usage.照片编号)
        ? { ...photo, 使用待办: `已确认，范围 ${String(usage.裁剪范围)}` }
        : photo,
    ),
  )
  return {
    ok: true,
    message: `素描已确认，照片 ${String(usage.照片编号)} 的范围 ${String(usage.裁剪范围)} 与授权人 ${authorizer} 已回写使用待办`,
  }
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
