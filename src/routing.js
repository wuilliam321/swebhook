function acceptsInput(operation, message) {
  const state = operation.state?.state;
  if (!operation.prompt?.messageId || !state || state === 'PROCESSING_REIMBURSEMENT') return false;
  if (message.photo?.length) return ['WAITING_REIMBURSEMENT_PHOTO', 'WAITING_FOR_AMOUNT'].includes(state);
  if (message.voice || message.audio) return state === 'WAITING_FOR_AMOUNT';
  if (!message.text || state === 'WAITING_REIMBURSEMENT_PHOTO') return false;
  return !operation.prompt.values || operation.prompt.values.includes(message.text);
}

function routeInput(session, message, callback) {
  const operations = session.owner.operations;
  const messageId = callback ? message.message_id : message.reply_to_message?.message_id;
  if (messageId !== undefined) {
    const matches = operations.filter(operation => operation.prompt?.messageId === messageId ||
      (callback && operation.attendances?.some(receipt => receipt.messageId === messageId)));
    return { operation: matches[0], reason: matches.length ? 'explicit_prompt' : 'foreign_or_stale_prompt', candidates: matches };
  }
  const candidates = operations.filter(operation => acceptsInput(operation, message));
  return { operation: candidates.length === 1 ? candidates[0] : undefined,
    reason: candidates.length > 1 ? 'ambiguous_input' : candidates.length ? 'expected_input' : 'no_compatible_operation', candidates };
}

module.exports = { routeInput };
