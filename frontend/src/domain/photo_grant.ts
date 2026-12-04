import type { ActionResult, EntryRow } from '@/data/types'

// 照片裁剪授权：负责人按照片、范围、领用人发放。撤权只收紧裁剪副本，
// 照片页仍保留原图办理；撤权后未办理的旧范围草稿不能继续拿旧许可。
export const MODULE = 'photo_grant'
export const ENTITY = '裁剪授权'
export const NAME = '照片裁剪授权'
export const OPERATION_TERM = '授权'
export const FIELDS = ['照片编号', '裁剪范围', '领用人', '授权人', '授权状态', '附注']
export const REQUIRED_FIELDS = ['照片编号', '裁剪范围', '领用人', '授权人']
export const STATUS_ORDER = ['已生效', '已撤销']
export const ACTION_RULES: Record<string, string> = {
  撤销授权: '已撤销',
}

export type DomainContext = {
  list: (key: string) => EntryRow[]
  save: (key: string, rows: EntryRow[]) => void
}

export type CreateOutcome = { ok: boolean; message: string; patch?: Record<string, string> }

function scopeOf(value: unknown): string {
  return String(value ?? '').trim().toUpperCase()
}

export function same(a: unknown, b: unknown): boolean {
  return scopeOf(a) === scopeOf(b)
}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

/** 同一条照片、同一范围、同一领用人只保留一条生效授权，避免重复发放。 */
export function customCreate(values: Record<string, string>, ctx: DomainContext): CreateOutcome {
  const duplicate = ctx
    .list(MODULE)
    .some(
      (grant) =>
        grant.status === '已生效' &&
        same(grant.照片编号, values.照片编号) &&
        same(grant.裁剪范围, values.裁剪范围) &&
        same(grant.领用人, values.领用人),
    )
  if (duplicate) {
    return { ok: false, message: '同一照片、范围与领用人已有生效授权' }
  }
  return {
    ok: true,
    message: '裁剪授权已登记',
    patch: { 授权状态: '已生效' },
  }
}

function withdrawSketch(ctx: DomainContext, sketchCode: string): void {
  if (!sketchCode) return
  ctx.save(
    'geo_desc',
    ctx.list('geo_desc').map((geo) =>
      same(geo.素描编号, sketchCode) && geo.status === '待确认'
        ? { ...geo, status: '已撤回', pending: false, abnormal: true }
        : geo,
    ),
  )
}

/** 撤权：只处理该照片、该范围下未办结的使用联，已确认记录与签发人原样保留。 */
export function customAction(
  action: string,
  row: EntryRow,
  ctx: DomainContext,
): ActionResult | null {
  if (action !== '撤销授权') {
    return null
  }
  if (row.status !== '已生效') {
    return { ok: false, message: `该授权当前状态为「${row.status}」，无需重复撤权` }
  }
  const photoId = row.照片编号
  const scope = row.裁剪范围

  ctx.save(
    MODULE,
    ctx.list(MODULE).map((grant) =>
      Number(grant.id) === Number(row.id)
        ? { ...grant, status: '已撤销', pending: false, abnormal: true }
        : grant,
    ),
  )

  const affected = ctx
    .list('photo_usage')
    .filter(
      (usage) =>
        same(usage.照片编号, photoId) &&
        same(usage.裁剪范围, scope) &&
        same(usage.领用人, row.领用人) &&
        (usage.status === '草稿' || usage.status === '待确认'),
    )
  for (const usage of affected) {
    withdrawSketch(ctx, String(usage.素描编号 ?? ''))
  }
  ctx.save(
    'photo_usage',
    ctx.list('photo_usage').map((usage) =>
      affected.some((item) => Number(item.id) === Number(usage.id))
        ? {
            ...usage,
            status: '已撤回',
            pending: false,
            abnormal: true,
            申请状态: '授权已撤销',
            素描状态: '未提交',
            承办人: '绘图人',
            退回说明: `照片 ${String(photoId)} 的范围 ${String(
              scope,
            )} 已撤权，未办理草稿不能擅用旧范围，请按当前获准范围重新领用`,
          }
        : usage,
    ),
  )
  ctx.save(
    'photo',
    ctx.list('photo').map((photo) =>
      same(photo.照片编号, photoId)
        ? { ...photo, 使用待办: `范围 ${String(scope)} 已撤权，待重新领用` }
        : photo,
    ),
  )

  const kept = ctx
    .list(MODULE)
    .filter(
      (grant) =>
        grant.status === '已生效' &&
        same(grant.照片编号, photoId) &&
        same(grant.领用人, row.领用人),
    )
    .map((grant) => String(grant.裁剪范围))
  return {
    ok: true,
    message: `照片 ${String(photoId)} 的范围 ${String(scope)} 已撤权；原图仍在照片页办理${
      kept.length ? `，当前获准范围：${kept.join('、')}` : ''
    }`,
  }
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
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
