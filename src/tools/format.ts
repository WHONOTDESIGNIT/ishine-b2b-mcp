/** 统一把结构化对象转成 MCP 文本结果（JSON 字符串，所有客户端都能直接解析） */
export function textResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}
