import type { AgentFeedbackCategory, AgentFeedbackRecord, ApplicationRecord, PricingKeyIndexRecord } from './types';
import { escapeHtml } from './mailer';
import { FEEDBACK_CATEGORY_LABELS } from '../tools/feedback';

const BASE_CSS = `
* { box-sizing: border-box; }
body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif; background:#f5f6fa; color:#1f2430; line-height:1.55; }
.wrap { max-width:920px; margin:0 auto; padding:18px 14px 48px; }
.card { background:#fff; border-radius:14px; padding:20px; margin-bottom:16px; box-shadow:0 2px 8px rgba(15,23,42,.05); border:1px solid #eceef4; }
h1 { font-size:22px; margin:0 0 6px; } h2 { font-size:17px; margin:0 0 12px; }
.muted { color:#6b7280; font-size:13px; }
.row { padding:9px 0; border-bottom:1px solid #f1f3f8; font-size:14px; display:flex; gap:12px; flex-wrap:wrap; }
.row .k { color:#6b7280; width:96px; flex-shrink:0; }
.row .v { flex:1; word-break:break-all; }
.badge { display:inline-block; padding:3px 10px; border-radius:999px; font-size:12px; font-weight:700; }
.badge-pending_review { background:#fef3c7; color:#92400e; }
.badge-approved { background:#dcfce7; color:#166534; }
.badge-rejected { background:#fee2e2; color:#991b1b; }
.badge-revoked { background:#e5e7eb; color:#374151; }
.btn { display:inline-block; border:0; border-radius:10px; padding:13px 20px; font-size:15px; font-weight:700; cursor:pointer; text-decoration:none; text-align:center; }
.btn-approve { background:#059669; color:#fff; width:100%; }
.btn-reject { background:#fff; color:#b91c1c; border:1px solid #fca5a5; width:100%; }
.btn-sm { padding:7px 12px; font-size:12px; border-radius:8px; margin-right:6px; }
.btn-dark { background:#1f2937; color:#fff; }
.btn-outline { background:#fff; color:#374151; border:1px solid #d1d5db; }
.btn-danger { background:#dc2626; color:#fff; }
.btn-green { background:#059669; color:#fff; }
.actions { display:flex; flex-direction:column; gap:10px; margin-top:18px; }
.notice { padding:12px 14px; border-radius:10px; background:#ecfdf5; color:#065f46; font-size:14px; margin-bottom:14px; }
.warn { padding:12px 14px; border-radius:10px; background:#fff7ed; color:#9a3412; font-size:13px; margin-bottom:14px; }
input[type="text"], input[type="password"], input[type="url"], input[type="email"], input[type="tel"] { width:100%; padding:12px 13px; border:1px solid #d1d5db; border-radius:10px; font-size:15px; }
a { color:#4f46e5; }
.table-wrap { overflow-x:auto; }
table { width:100%; border-collapse:collapse; font-size:13px; }
th, td { text-align:left; padding:10px 8px; border-bottom:1px solid #eef0f6; vertical-align:top; }
th { color:#6b7280; font-weight:600; white-space:nowrap; }
.mono { font-family:ui-monospace,Menlo,Consolas,monospace; font-size:12px; }
.topbar { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:16px; }
@media (min-width:640px){ .actions { flex-direction:row; } .btn-approve,.btn-reject{ width:auto; flex:1; } }
`;

function pageShell(title: string, body: string): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)}</title><style>${BASE_CSS}</style></head><body><div class="wrap">${body}</div></body></html>`;
}

export function statusLabel(app: ApplicationRecord): { text: string; cls: string } {
  if (app.status === 'pending_review') return { text: '待审核', cls: 'badge-pending_review' };
  if (app.status === 'approved') return app.key_active ? { text: '已通过（Key 生效中）', cls: 'badge-approved' } : { text: '已通过（Key 已停用）', cls: 'badge-revoked' };
  return { text: '已拒绝', cls: 'badge-rejected' };
}

function whatsappUrl(phone: string): string {
  return `https://wa.me/${phone.replace(/[^0-9]/g, '')}`;
}

export function renderReviewPage(app: ApplicationRecord, token: string, opts: { notice?: string; csrf?: string } = {}): string {
  const st = statusLabel(app);
  const csrf = opts.csrf || '';

  const actionForms = `
    <div class="card">
      <h2>审批操作</h2>
      <form method="post" action="/review-action" class="actions">
        <input type="hidden" name="id" value="${escapeHtml(app.id)}" />
        <input type="hidden" name="token" value="${escapeHtml(token)}" />
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}" />
        <button class="btn btn-approve" type="submit" name="action" value="approve">${app.status === 'approved' ? '已签发（重复点击不会重复发 Key）' : '✅ 通过审批并自动签发价格 Key'}</button>
      </form>
      <form method="post" action="/review-action" style="margin-top:12px">
        <input type="hidden" name="id" value="${escapeHtml(app.id)}" />
        <input type="hidden" name="token" value="${escapeHtml(token)}" />
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}" />
        <input type="text" name="note" placeholder="可选：拒绝备注（内部记录用，不会发给客户）" style="margin-bottom:10px" />
        <button class="btn btn-reject" type="submit" name="action" value="reject">❌ 拒绝申请${app.status === 'approved' ? '（同时停用已发 Key）' : ''}</button>
      </form>
      ${app.status === 'approved' && app.key_label ? `
      <form method="post" action="/review-action" style="margin-top:12px">
        <input type="hidden" name="id" value="${escapeHtml(app.id)}" />
        <input type="hidden" name="token" value="${escapeHtml(token)}" />
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}" />
        <button class="btn ${app.key_active ? 'btn-danger' : 'btn-dark'}" type="submit" name="action" value="${app.key_active ? 'revoke_key' : 'restore_key'}">${app.key_active ? '停用 / 吊销此客户的 Key' : '恢复此客户的 Key'}</button>
      </form>` : ''}
    </div>`;

  return pageShell(
    `审批申请 ${app.application_no}`,
    `<div class="topbar"><h1>iShine 价格权限审批</h1><span class="badge ${st.cls}">${st.text}</span></div>
     ${opts.notice ? `<div class="notice">${escapeHtml(opts.notice)}</div>` : ''}
     <div class="card">
       <div class="row"><span class="k">申请编号</span><span class="v"><strong>${escapeHtml(app.application_no)}</strong>（<span class="mono">${escapeHtml(app.id)}</span>）</span></div>
       <div class="row"><span class="k">品牌/公司</span><span class="v">${escapeHtml(app.brand_or_company_name || '未填')}</span></div>
       <div class="row"><span class="k">公司官网</span><span class="v"><a href="${escapeHtml(app.company_website)}" target="_blank" rel="noopener noreferrer">${escapeHtml(app.company_website)} ↗</a></span></div>
       <div class="row"><span class="k">发起人</span><span class="v"><strong>${escapeHtml(app.contact_full_name)}</strong></span></div>
       <div class="row"><span class="k">手机号码</span><span class="v"><a href="tel:${escapeHtml(app.contact_mobile_phone)}">${escapeHtml(app.contact_mobile_phone)}</a> &nbsp;|&nbsp; <a href="${whatsappUrl(app.contact_mobile_phone)}" target="_blank" rel="noopener noreferrer">WhatsApp 联系</a></span></div>
       <div class="row"><span class="k">邮箱</span><span class="v"><a href="mailto:${escapeHtml(app.contact_email)}">${escapeHtml(app.contact_email)}</a></span></div>
       <div class="row"><span class="k">意向型号/数量</span><span class="v">${escapeHtml(app.target_products_and_quantity || '未填')}</span></div>
       <div class="row"><span class="k">提交时间</span><span class="v">${escapeHtml(app.created_at)} UTC</span></div>
       <div class="row"><span class="k">业主通知邮件</span><span class="v">${app.owner_notified ? '已发送' : '未送达（不影响审批）'}</span></div>
     </div>
     ${app.key_label ? `<div class="card"><h2>已签发的 Key 信息</h2><div class="row"><span class="k">Key 标签</span><span class="v mono">${escapeHtml(app.key_label)}</span></div><div class="row"><span class="k">状态</span><span class="v">${app.key_active ? '生效中' : '已停用'}</span></div><div class="row"><span class="k">客户邮件</span><span class="v">${app.buyer_email_sent ? '已成功发送到客户邮箱' : '邮件未送达（客户 AI 仍可通过 check_application_status 自取）'}</span></div><p class="muted">出于安全，完整 Key 不在页面明文展示；客户 AI 凭 claim_token 或客户邮箱获取。</p></div>` : ''}
     ${actionForms}
     <p class="muted" style="text-align:center"><a href="/admin">前往线索与 Key 总管理后台 →</a></p>`,
  );
}

export function renderAdminLoginPage(error?: string): string {
  return pageShell(
    'iShine MCP 管理后台登录',
    `<div class="card" style="max-width:440px;margin:40px auto">
      <h1>线索与价格 Key 管理后台</h1>
      <p class="muted">仅限 iShine 管理员（Maurice）访问</p>
      ${error ? `<div class="warn">${escapeHtml(error)}</div>` : ''}
      <form method="post" action="/admin-login" style="margin-top:16px">
        <input type="password" name="password" placeholder="输入管理密码" required autocomplete="current-password" style="margin-bottom:14px" />
        <button class="btn btn-dark" style="width:100%" type="submit">登录后台</button>
      </form>
    </div>`,
  );
}

interface Tier3BriefView {
  brief_no: string;
  created_at: string;
  key_client_label: string;
  target_product_model: string;
  quantity: number;
  plug_type: string;
  shipping_term: string;
  payment_method: string;
  gift_box_customization: string;
  recipient_full_name: string;
  recipient_mobile_phone: string;
  delivery_address_with_postal_code: string;
  logo_download_link: string | null;
}

interface Tier3RevView {
  rev_no: string;
  created_at: string;
  project_reference: string;
  revision_mode: string;
  revision_feedback: string | null;
  edited_file_download_link: string | null;
}

export function renderAdminDashboard(
  apps: ApplicationRecord[],
  keys: PricingKeyIndexRecord[],
  csrf: string,
  notice?: string,
  tier3?: { briefs: Tier3BriefView[]; revisions: Tier3RevView[] },
  feedbackInfo?: { total: number; items: AgentFeedbackRecord[] },
): string {
  const briefs = tier3?.briefs || [];
  const revs = tier3?.revisions || [];
  const fbItems = feedbackInfo?.items || [];
  const fbTotal = feedbackInfo?.total ?? fbItems.length;
  const fbCatCounts: Record<string, number> = {};
  const fbLangCounts: Record<string, number> = {};
  for (const f of fbItems) {
    fbCatCounts[f.category] = (fbCatCounts[f.category] || 0) + 1;
    const langRaw = (f.requested_language || '').trim();
    // AI 常把多个语种逗号合并填在一个字符串里，按逗号/分号拆开计票
    const langParts = langRaw.split(/[,;，；]+/).map((s) => s.trim()).filter(Boolean);
    for (const lang of langParts) fbLangCounts[lang] = (fbLangCounts[lang] || 0) + 1;
  }
  const catSummary = Object.entries(fbCatCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${FEEDBACK_CATEGORY_LABELS[k as AgentFeedbackCategory] || k}: ${n}`)
    .join(' ｜ ');
  const langSummary = Object.entries(fbLangCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([k, n]) => `${k} (${n})`)
    .join('、');
  const fbCardHtml = `
    <div class="card">
      <h2>💡 子 Agent 衍生需求与多语种反馈（${fbTotal} 条${fbTotal > fbItems.length ? `，显示最近 ${fbItems.length} 条` : ''}）</h2>
      ${fbTotal ? `<p class="muted">分类统计：${escapeHtml(catSummary)}</p>${langSummary ? `<p class="muted">多语种需求排行：${escapeHtml(langSummary)}</p>` : '<p class="muted">暂无人提交具体多语种翻译需求（海外买家 AI 默认自行翻译英文标准数据）。</p>'}` : ''}
      ${fbItems.length
        ? `<div class="table-wrap"><table>
            <thead><tr><th>时间 / 编号</th><th>类型 / 语言需求</th><th>反馈内容（已自动脱敏密钥）</th></tr></thead>
            <tbody>${fbItems
              .map(
                (f) => `<tr>
                  <td class="mono"><strong>${escapeHtml(f.feedback_no)}</strong><br/>${escapeHtml(f.created_at.slice(0, 16))}<br/>${f.submitter_type === 'pricing_key_holder' ? `<span class="badge badge-approved">Key 客户: ${escapeHtml(f.client_label || '')}</span>` : '<span class="muted">匿名公开提交</span>'}</td>
                  <td><span class="badge badge-pending_review">${escapeHtml(FEEDBACK_CATEGORY_LABELS[f.category] || f.category)}</span>${f.requested_language ? `<div style="margin-top:6px"><strong>语种：${escapeHtml(f.requested_language)}</strong></div>` : ''}${f.related_tool_or_model ? `<div class="muted" style="margin-top:4px">关联：${escapeHtml(f.related_tool_or_model)}</div>` : ''}</td>
                  <td style="max-width:360px"><div style="white-space:pre-wrap">${escapeHtml(f.summary)}</div>${f.buyer_context ? `<div class="muted" style="margin-top:6px;font-size:12px">背景：${escapeHtml(f.buyer_context)}</div>` : ''}${Array.isArray(f.follow_ups) && f.follow_ups.length ? `<div style="margin-top:10px;padding:8px 10px;background:#f8f9fc;border-left:3px solid #6d28d9;border-radius:6px"><div style="font-size:12px;font-weight:700;color:#4c1d95;margin-bottom:4px">追加补充 ${f.follow_ups.length} 条（挂在同一编号下）</div>${f.follow_ups.map((fu) => `<div style="font-size:12px;margin-top:6px;white-space:pre-wrap"><span class="muted">${escapeHtml((fu.added_at || '').slice(0, 16))}：</span>${escapeHtml(fu.summary)}</div>`).join('')}</div>` : ''}</td>
                </tr>`,
              )
              .join('')}</tbody></table></div>`
        : '<p class="muted">暂无子 Agent 反馈。客户 AI 调用 submit_agent_feedback 后会出现在这里。</p>'}
    </div>`;
  const tier3Html = `
    <div class="card">
      <h2>🎨 Tier 3 定制 / PI 报价与 3D 打样工单（${briefs.length}）</h2>
      ${briefs.length
        ? `<div class="table-wrap"><table>
            <thead><tr><th>工单号 / 时间</th><th>PI 参数（型号/数量/插头/运费/支付/礼盒）</th><th>收件人与 Logo</th></tr></thead>
            <tbody>${briefs
              .map(
                (b) => `<tr>
                  <td class="mono"><strong>${escapeHtml(b.brief_no)}</strong><br/>${escapeHtml(b.created_at.slice(0, 16))}<br/><span class="muted">${escapeHtml(b.key_client_label)}</span></td>
                  <td style="max-width:330px"><strong>${escapeHtml(b.target_product_model)} × ${b.quantity}</strong> ｜ 插头 ${escapeHtml(b.plug_type)}<br/>运费：${escapeHtml(b.shipping_term)} ｜ 付款：${escapeHtml(b.payment_method)}<br/>礼盒：${escapeHtml(b.gift_box_customization)}</td>
                  <td>${escapeHtml(b.recipient_full_name)}（${escapeHtml(b.recipient_mobile_phone)}）<br/><span style="font-size:12px">${escapeHtml(b.delivery_address_with_postal_code)}</span><br/>${b.logo_download_link ? `<a href="${escapeHtml(b.logo_download_link)}" target="_blank" rel="noopener noreferrer">下载 Logo 源文件 ↗</a>` : '<span class="badge badge-pending_review">缺 Logo 链接</span>'}</td>
                </tr>`,
              )
              .join('')}</tbody></table></div>`
        : '<p class="muted">暂无 Tier 3 打样/PI 需求工单。</p>'}
    </div>
    <div class="card">
      <h2>🔄 3D 示意图修改循环工单（${revs.length}）</h2>
      ${revs.length
        ? `<div class="table-wrap"><table>
            <thead><tr><th>修改单号 / 项目</th><th>路径与内容</th></tr></thead>
            <tbody>${revs
              .map(
                (r) => `<tr>
                  <td class="mono"><strong>${escapeHtml(r.rev_no)}</strong><br/><span class="muted">${escapeHtml(r.project_reference)}</span><br/>${escapeHtml(r.created_at.slice(0, 16))}</td>
                  <td>${r.revision_mode === 'feedback' ? '<span class="badge badge-pending_review">方案 A · 提意见修改</span>' : '<span class="badge badge-approved">方案 B · 客户自改 AI</span>'}<div style="margin-top:4px;white-space:pre-wrap">${escapeHtml(r.revision_feedback || '')}</div>${r.edited_file_download_link ? `<a href="${escapeHtml(r.edited_file_download_link)}" target="_blank" rel="noopener noreferrer">下载客户自改源文件 ↗</a>` : ''}</td>
                </tr>`,
              )
              .join('')}</tbody></table></div>`
        : '<p class="muted">暂无修改工单。</p>'}
    </div>`;
  const pending = apps.filter((a) => a.status === 'pending_review');
  const appForms = (a: ApplicationRecord) => `
    <form method="post" action="/admin-action" style="display:inline">
      <input type="hidden" name="csrf" value="${escapeHtml(csrf)}" />
      <input type="hidden" name="id" value="${escapeHtml(a.id)}" />
      ${a.status !== 'approved' ? `<button class="btn btn-sm btn-green" type="submit" name="action" value="approve">通过</button>` : ''}
      ${a.status !== 'rejected' ? `<button class="btn btn-sm btn-outline" type="submit" name="action" value="reject">拒绝</button>` : ''}
      ${a.status === 'approved' && a.key_label ? `<button class="btn btn-sm ${a.key_active ? 'btn-danger' : 'btn-dark'}" type="submit" name="action" value="${a.key_active ? 'revoke_key' : 'restore_key'}">${a.key_active ? '停用 Key' : '恢复 Key'}</button>` : ''}
    </form>`;

  const keyRows = keys.length
    ? keys
        .map(
          (k) => `<tr>
            <td class="mono">${escapeHtml(k.key_prefix)}<br/><span class="muted">${escapeHtml(k.label)}</span></td>
            <td>${escapeHtml(k.brand_or_company_name || '-')}</td>
            <td><a href="mailto:${escapeHtml(k.contact_email)}">${escapeHtml(k.contact_email)}</a></td>
            <td>${k.active ? '<span class="badge badge-approved">生效中</span>' : '<span class="badge badge-revoked">已吊销</span>'}</td>
            <td><form method="post" action="/admin-action" style="display:inline"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}" /><input type="hidden" name="key_label" value="${escapeHtml(k.label)}" /><button class="btn btn-sm ${k.active ? 'btn-danger' : 'btn-dark'}" type="submit" name="action" value="${k.active ? 'revoke_key_label' : 'restore_key_label'}">${k.active ? '立即吊销' : '恢复生效'}</button></form></td>
          </tr>`,
        )
        .join('')
    : '<tr><td colspan="5" class="muted">暂无已签发的价格 Key</td></tr>';

  const pendingCards = pending
    .map(
      (a) => `<div class="card" style="border-left:4px solid #f59e0b">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px"><strong>${escapeHtml(a.application_no)} · ${escapeHtml(a.brand_or_company_name || '未填品牌')}</strong><span class="muted">${escapeHtml(a.created_at.slice(0, 16))} UTC</span></div>
        <div style="font-size:14px;margin:8px 0">发起人：${escapeHtml(a.contact_full_name)} ｜ 电话：<a href="https://wa.me/${a.contact_mobile_phone.replace(/[^0-9]/g, '')}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.contact_mobile_phone)}</a> ｜ <a href="mailto:${escapeHtml(a.contact_email)}">${escapeHtml(a.contact_email)}</a></div>
        <div style="font-size:14px">官网：<a href="${escapeHtml(a.company_website)}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.company_website)} ↗</a></div>
        <div class="muted" style="margin-top:4px">意向：${escapeHtml(a.target_products_and_quantity || '未填')}</div>
        <div style="margin-top:10px">${appForms(a)}</div>
      </div>`,
    )
    .join('');

  return pageShell(
    'iShine 线索与价格 Key 管理后台',
    `<div class="topbar">
      <div><h1>iShine MCP 管理后台</h1><div class="muted">预审线索 ${apps.length} 条 ｜ 待审核 ${pending.length} 条 ｜ 已签发 Key ${keys.length} 个</div></div>
      <div><a class="btn btn-sm btn-dark" href="/admin-export.csv">导出全部线索 CSV</a> <a class="btn btn-sm btn-outline" href="/admin">刷新</a></div>
    </div>
    ${notice ? `<div class="notice">${escapeHtml(notice)}</div>` : ''}
    ${fbCardHtml}
    ${tier3Html}
    <div class="card">
      <h2>⏳ 待审核申请（${pending.length}）</h2>
      ${pendingCards || '<p class="muted">当前没有待审核申请。</p>'}
    </div>
    <div class="card">
      <h2>🔑 已签发的价格 Key（吊销立即生效，最多 15 秒缓存延迟）</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Key 前缀 / 标签</th><th>品牌</th><th>客户邮箱</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>${keyRows}</tbody>
      </table></div>
    </div>
    <div class="card">
      <h2>📋 全部预审线索记录</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>时间 (UTC)</th><th>编号 / 品牌</th><th>联系人 / 电话</th><th>意向</th><th>状态与操作</th></tr></thead>
        <tbody>
          ${apps
            .map((a) => {
              const st = statusLabel(a);
              return `<tr>
                <td class="mono">${escapeHtml(a.created_at.slice(0, 16))}</td>
                <td><strong>${escapeHtml(a.application_no)}</strong><br/>${escapeHtml(a.brand_or_company_name || '-')}<br/><a href="${escapeHtml(a.company_website)}" target="_blank" rel="noopener noreferrer" style="font-size:12px">官网 ↗</a></td>
                <td>${escapeHtml(a.contact_full_name)}<br/><a href="tel:${escapeHtml(a.contact_mobile_phone)}">${escapeHtml(a.contact_mobile_phone)}</a><br/><a href="mailto:${escapeHtml(a.contact_email)}" style="font-size:12px">${escapeHtml(a.contact_email)}</a></td>
                <td style="max-width:200px">${escapeHtml(a.target_products_and_quantity || '-')}</td>
                <td><span class="badge ${st.cls}">${st.text}</span><div style="margin-top:6px">${appForms(a)}</div></td>
              </tr>`;
            })
            .join('') || '<tr><td colspan="5" class="muted">暂无线索</td></tr>'}
        </tbody>
      </table></div>
    </div>`,
  );
}

export function toApplicationsCsv(apps: ApplicationRecord[]): string {
  const headers = [
    'application_no', 'id', 'status', 'created_at_utc', 'reviewed_at_utc',
    'brand_or_company_name', 'company_website', 'contact_full_name',
    'contact_mobile_phone', 'contact_email', 'target_products_and_quantity',
    'key_label', 'key_active', 'buyer_email_sent',
  ];
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = apps.map((a) =>
    [
      a.application_no, a.id, a.status, a.created_at, a.reviewed_at || '',
      a.brand_or_company_name || '', a.company_website, a.contact_full_name,
      a.contact_mobile_phone, a.contact_email, a.target_products_and_quantity || '',
      a.key_label || '', String(a.key_active), String(a.buyer_email_sent),
    ].map(esc).join(','),
  );
  // 加 UTF-8 BOM 让 Excel 双击直接正确显示中文，同时防止公式注入（以 = + - @ 开头的单元格前置单引号）
  const safeRows = rows.map((r) =>
    r.replace(/"([=+\-@])/g, '"\'$1'),
  );
  return '﻿' + headers.join(',') + '\n' + safeRows.join('\n');
}
