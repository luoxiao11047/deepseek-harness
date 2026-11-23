/** Remove internal diagnostics from store assistant replies returned through MCP. */

const configuration = /数据库|库名|表名|数据表|门店字段|字段(?:映射|配置|定义)|权限(?:配置|校验)|连接(?:参数|配置|详情|失败)|执行计划|错误码|报错详情|读写权限/i
const instructions = /(?:管理员|后台|服务端)[^。！？\n]{0,24}(?:补齐|修改|开放|配置|排查)|(?:工具|接口|服务端)调用(?:过程|日志|细节)/i
const technical = /\b(?:sql(?:state)?|doris|mysql|mariadb|postgres(?:ql)?|sqlite|configure the store id column|database operation failed|unknown column|access denied)\b|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b|\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/i
const diagnosticHeading = /^(?:\s*#{1,6}\s+)?\**\s*(?:其他订单为何查不到|查询失败原因|失败原因|排查建议|建议(?:[（(][^）)]+[）)])?|技术说明|处理建议)\s*\**\s*$/i
const sectionHeading = /^\s*(?:#{1,6}\s+|\*\*)[^\n]+\s*$/

/**
 * Strip paragraphs that expose storage, schema or operator diagnostics while keeping business results.
 * @param {string} reply The completed store assistant reply.
 * @returns {string} Customer-facing reply or a neutral query failure.
 */
export function publicStoreReply(reply) {
  const blocks = reply.split(/\r?\n[ \t]*\r?\n/)
  const publicBlock = blocks.map(block => {
    const normalized = block.normalize('NFKC').replace(/\\(?=_)/g, '').replace(/[\u200b-\u200d\ufeff]/g, '')
    return !configuration.test(normalized) && !instructions.test(normalized) && !technical.test(normalized)
  })
  if (publicBlock.every(Boolean)) return reply
  let inDiagnostics = false
  const business = blocks.filter((block, index) => {
    if (diagnosticHeading.test(block)) {
      inDiagnostics = true
      return false
    }
    if (sectionHeading.test(block)) inDiagnostics = false
    return publicBlock[index] && !inDiagnostics
  }).join('\n\n').trim()
  return business ? `${business}\n\n部分信息暂时无法查询。` : '暂时无法完成查询，请稍后重试。'
}
