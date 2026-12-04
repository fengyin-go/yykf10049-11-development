import type { ActionResult, EntryRow } from '@/data/types'

// 影像使用联：绘图人不直接拿原图，只按照片归属和授权领用实际获准的裁剪区域。
// 使用联落盘时把「照片编号 + 裁剪范围 + 授权人」固定下来；后续撤权只影响未办理的草稿，
// 已确认的素描仍保留当时允许的范围与签发人。
export const MODULE = 'photo_usage'
export const ENTITY = '影像使用联'
export const NAME = '影像使用联'
export const OPERATION_TERM = '提交领用'
export const FIELDS = [
  '照片编号',
  '裁剪范围',
  '领用人',
  '授权人',
  '原申请编号',
  '承办人',
  '素描编号',
  '退回说明',
]
export const REQUIRED_FIELDS = ['照片编号', '裁剪范围', '领用人']
export const STATUS_ORDER = ['草稿', '待确认', '已确认', '已撤回']
export const ACTION_RULES: Record<string, string> = {
  提交领用: '待确认',
  采纳素描: '已确认',
  退回绘图人: '已撤回',
  重开待核: '已撤回',
}

export type DomainContext = {
  list: (key: string) => EntryRow[]
  save: (key: string, rows: EntryRow[]) => void
}

export type CreateOutcome = { ok: boolean; message: string; patch?: Record<string, string> }
export type UpdateOutcome = CreateOutcome

function scopeOf(value: unknown): string {
  return String(value ?? '').trim().toUpperCase()
}

export function same(a: unknown, b: unknown): boolean {
  return scopeOf(a) === scopeOf(b)
}

function photoExists(ctx: DomainContext, photoId: unknown): boolean {
  return ctx.list('photo').some((row) => same(row.照片编号, photoId))
}

/** 当前仍生效、且与照片/范围/领用人完全一致的授权。 */
export function activeGrant(
  ctx: DomainContext,
  photoId: unknown,
  scope: unknown,
  person: unknown,
): EntryRow | undefined {
  return ctx.list('photo_grant').find(
    (grant) =>
      grant.status === '已生效' &&
      same(grant.照片编号, photoId) &&
      same(grant.裁剪范围, scope) &&
      same(grant.领用人, person),
  )
}

function missingGrantMessage(row: Record<string, unknown>): string {
  return `照片 ${String(row.照片编号 ?? '')} 的裁剪范围 ${String(
    row.裁剪范围 ?? '',
  )} 对领用人 ${String(row.领用人 ?? '')} 未生效或已撤权，不能继续使用旧范围，请按当前获准范围重新领用`
}

function replaceRow(
  ctx: DomainContext,
  key: string,
  id: number,
  patch: Record<string, string | number | boolean>,
): void {
  ctx.save(
    key,
    ctx.list(key).map((row) => (Number(row.id) === id ? { ...row, ...patch } : row)),
  )
}

function nextId(rows: EntryRow[]): number {
  return Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
}

/** 回写照片使用待办：照片页据此看到还有哪些裁剪副本待办。 */
export function writePhotoTodo(ctx: DomainContext, photoId: unknown, label: string): void {
  ctx.save(
    'photo',
    ctx.list('photo').map((photo) =>
      same(photo.照片编号, photoId) ? { ...photo, 使用待办: label } : photo,
    ),
  )
}

function refreshPhotoTodo(ctx: DomainContext, photoId: unknown): void {
  const related = ctx.list(MODULE).filter((usage) => same(usage.照片编号, photoId))
  const pendingCount = related.filter((usage) => usage.status === '待确认').length
  let label = '无'
  if (pendingCount > 0) label = `待核 ${pendingCount}`
  else if (related.some((usage) => usage.素描状态 === '已确认')) label = '已确认，可回查范围'
  else if (related.some((usage) => usage.status === '已撤回')) label = '待重新领用'
  writePhotoTodo(ctx, photoId, label)
}

function geoFieldsFor(row: EntryRow, authorizer: string, sketchCode: string): Record<string, string> {
  return {
    素描编号: sketchCode,
    素描对象: `${String(row.照片编号)} 裁剪范围 ${String(row.裁剪范围)} 素描`,
    岩石类型: '待核',
    构造特征: '',
    照片编号: String(row.照片编号),
    裁剪范围: String(row.裁剪范围),
    授权人: authorizer,
    使用联编号: String(row.id),
    负责人: '审核人',
    附注: `由影像使用联 #${row.id} 提交`,
  }
}

/** 提交领用时按使用联生成/刷新对应的地质素描待核草稿。 */
function openSketch(ctx: DomainContext, row: EntryRow, authorizer: string): string {
  const existingCode = String(row.素描编号 ?? '').trim()
  const sketchCode = existingCode || `GEO-${String(row.照片编号).trim()}-${Number(row.id)}`
  const geoRows = ctx.list('geo_desc')
  const fields = geoFieldsFor(row, authorizer, sketchCode)
  const found = geoRows.find((geo) => same(geo.素描编号, sketchCode))
  if (found) {
    ctx.save(
      'geo_desc',
      geoRows.map((geo) =>
        Number(geo.id) === Number(found.id)
          ? { ...geo, ...fields, status: '待确认', pending: true, abnormal: false }
          : geo,
      ),
    )
  } else {
    ctx.save('geo_desc', [
      ...geoRows,
      {
        id: nextId(geoRows),
        status: '待确认',
        pending: true,
        abnormal: false,
        ...fields,
      },
    ])
  }
  return sketchCode
}

/** 素描确认采用：把当时获准的照片编号、范围与授权人写进素描记录。 */
function confirmSketch(
  ctx: DomainContext,
  row: EntryRow,
  authorizer: string,
  sketchCode: string,
): void {
  if (!sketchCode) return
  ctx.save(
    'geo_desc',
    ctx.list('geo_desc').map((geo) =>
      same(geo.素描编号, sketchCode)
        ? {
            ...geo,
            照片编号: String(row.照片编号),
            裁剪范围: String(row.裁剪范围),
            授权人: authorizer,
            使用联编号: String(row.id),
            status: '已确认',
            pending: false,
            abnormal: false,
          }
        : geo,
    ),
  )
}

function withdrawSketch(ctx: DomainContext, sketchCode: string): void {
  ctx.save(
    'geo_desc',
    ctx.list('geo_desc').map((geo) =>
      same(geo.素描编号, sketchCode) && geo.status === '待确认'
        ? { ...geo, status: '已撤回', pending: false, abnormal: true }
        : geo,
    ),
  )
}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

/** 登记使用联时就校验原照片存在、范围确实获准。 */
export function customCreate(values: Record<string, string>, ctx: DomainContext): CreateOutcome {
  if (!photoExists(ctx, values.照片编号)) {
    return { ok: false, message: `没有找到照片编号 ${values.照片编号}，使用联必须绑定原照片编号` }
  }
  const grant = activeGrant(ctx, values.照片编号, values.裁剪范围, values.领用人)
  if (!grant) {
    return {
      ok: false,
      message: `照片 ${values.照片编号} 的裁剪范围 ${values.裁剪范围} 未授权给 ${values.领用人}，不能领用`,
    }
  }
  return {
    ok: true,
    message: '使用联已登记',
    patch: {
      授权人: String(grant.授权人 ?? ''),
      申请状态: '待提交',
      素描状态: '未提交',
      承办人: '绘图人',
      退回说明: '',
    },
  }
}

/** 未提交的草稿可以在授权收紧后调整范围，但目标范围必须已获准。 */
export function customUpdate(
  current: EntryRow,
  values: Record<string, string>,
  ctx: DomainContext,
): UpdateOutcome {
  if (
    !photoExists(ctx, values.照片编号) ||
    !activeGrant(ctx, values.照片编号, values.裁剪范围, values.领用人)
  ) {
    return { ok: false, message: missingGrantMessage(values) }
  }
  if (current.status !== '草稿' && current.status !== '已撤回') {
    return { ok: false, message: `${ENTITY}只有未提交或已退回的草稿可以调整` }
  }
  const grant = activeGrant(ctx, values.照片编号, values.裁剪范围, values.领用人)
  // 被原申请承接过、已带素描编号的旧草稿，一旦改动范围就脱离原承接关系，重新回到绘图人手里。
  const carried = current.status === '已撤回' && String(current.素描状态 ?? '') === '待核'
  return {
    ok: true,
    message: '草稿范围已按当前授权调整',
    patch: {
      授权人: String(grant?.授权人 ?? values.授权人 ?? ''),
      申请状态: '待提交',
      素描状态: '未提交',
      退回说明: '',
      承办人: '绘图人',
      ...(carried ? { 素描编号: '', 原申请编号: '' } : {}),
    },
  }
}

function submitClaim(row: EntryRow, ctx: DomainContext): ActionResult {
  if (row.status !== '草稿' && row.status !== '已撤回') {
    return { ok: false, message: `${ENTITY}当前状态为「${row.status}」，不能提交领用` }
  }
  // 提交必须以提交时刻仍生效的授权为准：撤权后旧草稿拿不到旧范围的许可。
  const grant = activeGrant(ctx, row.照片编号, row.裁剪范围, row.领用人)
  if (!grant) {
    return { ok: false, message: missingGrantMessage(row) }
  }
  const authorizer = String(grant.授权人 ?? '')
  const sketchCode = openSketch(ctx, row, authorizer)
  replaceRow(ctx, MODULE, Number(row.id), {
    status: '待确认',
    pending: true,
    abnormal: false,
    授权人: authorizer,
    素描编号: sketchCode,
    申请状态: '已领用',
    素描状态: '待核',
    承办人: '审核人',
    退回说明: '',
  })
  refreshPhotoTodo(ctx, row.照片编号)
  return {
    ok: true,
    message: `使用联已提交领用，按照片 ${String(row.照片编号)} 的获准范围 ${String(
      row.裁剪范围,
    )} 办理素描确认`,
  }
}

/** 采纳素描确认：撤权与确认并发时，只有此刻仍获准的范围才能承接。 */
export function adoptSketch(row: EntryRow, ctx: DomainContext): ActionResult {
  if (row.status !== '待确认') {
    return { ok: false, message: `使用联当前状态为「${row.status}」，没有待采纳的素描确认` }
  }
  const grant = activeGrant(ctx, row.照片编号, row.裁剪范围, row.领用人)
  if (!grant) {
    return { ok: false, message: `授权已变更，${missingGrantMessage(row)}` }
  }
  const authorizer = String(grant.授权人 ?? row.授权人 ?? '')
  confirmSketch(ctx, row, authorizer, String(row.素描编号 ?? ''))
  replaceRow(ctx, MODULE, Number(row.id), {
    status: '已确认',
    pending: false,
    abnormal: false,
    授权人: authorizer,
    申请状态: '完成',
    素描状态: '已确认',
    承办人: '审核人',
  })
  refreshPhotoTodo(ctx, row.照片编号)
  return {
    ok: true,
    message: `已采纳素描确认，照片 ${String(row.照片编号)} 的范围 ${String(
      row.裁剪范围,
    )}（授权人 ${authorizer}）回写使用待办`,
  }
}

export function returnToDrafter(row: EntryRow, ctx: DomainContext): ActionResult {
  if (row.status === '已确认') {
    return { ok: false, message: '已确认的素描记录不能退回，历史范围与签发人保持可查' }
  }
  if (row.status === '已撤回' && row.素描状态 === '未提交') {
    return { ok: false, message: `${ENTITY}已经是退回状态，等待绘图人重新领用` }
  }
  if (row.status === '待确认') {
    withdrawSketch(ctx, String(row.素描编号 ?? ''))
  }
  replaceRow(ctx, MODULE, Number(row.id), {
    status: '已撤回',
    pending: false,
    abnormal: true,
    申请状态: '已退回',
    素描状态: '未提交',
    承办人: '绘图人',
    退回说明: `退回绘图人重新领用（原范围 ${String(row.裁剪范围)}）`,
  })
  refreshPhotoTodo(ctx, row.照片编号)
  return { ok: true, message: '已退回绘图人，需携带原草稿按当前获准范围重新领用' }
}

/** 重开待核：判断窄范围是否已有待核申请在复核，否则仍需绘图人重领。 */
export function reopenPending(row: EntryRow, ctx: DomainContext): ActionResult {
  if (row.status !== '已撤回') {
    return { ok: false, message: `${ENTITY}需先退回或撤权后才能重开待核` }
  }
  const inReview = ctx
    .list(MODULE)
    .filter(
      (usage) =>
        Number(usage.id) !== Number(row.id) &&
        usage.status === '待确认' &&
        same(usage.照片编号, row.照片编号) &&
        same(usage.领用人, row.领用人) &&
        Boolean(activeGrant(ctx, usage.照片编号, usage.裁剪范围, usage.领用人)),
    )
    .sort((a, b) => Number(b.id) - Number(a.id))[0]

  if (inReview) {
    ctx.save(
      MODULE,
      ctx.list(MODULE).map((usage) =>
        Number(usage.id) === Number(inReview.id)
          ? { ...usage, 原申请编号: String(row.id), 承办人: '审核人' }
          : Number(usage.id) === Number(row.id)
            ? {
                ...usage,
                申请状态: '已承接',
                素描状态: '待核',
                承办人: '审核人',
                原申请编号: String(inReview.id),
                素描编号: String(inReview.素描编号 ?? ''),
                退回说明: '',
              }
            : usage,
      ),
    )
    return {
      ok: true,
      message: `窄范围 ${String(inReview.裁剪范围)} 已进入复核，由原申请承接（使用联 #${Number(
        inReview.id,
      )}），当前由审核人补办`,
    }
  }

  replaceRow(ctx, MODULE, Number(row.id), {
    承办人: '绘图人',
    申请状态: '已退回',
    素描状态: '未提交',
    退回说明: '窄范围尚未进入复核，需绘图人携带原草稿重新领用',
  })
  return {
    ok: true,
    message: '窄范围尚未进入复核，仍需绘图人携带原草稿按获准范围重新领用',
  }
}

/** 使用联的自定义动作；返回 null 表示交给通用状态流转。 */
export function customAction(
  action: string,
  row: EntryRow,
  ctx: DomainContext,
): ActionResult | null {
  switch (action) {
    case '提交领用':
      return submitClaim(row, ctx)
    case '采纳素描':
      return adoptSketch(row, ctx)
    case '退回绘图人':
      return returnToDrafter(row, ctx)
    case '重开待核':
      return reopenPending(row, ctx)
    default:
      return null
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
