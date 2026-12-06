const OPTIONAL_OUTFIT_PIECES = ['outerwear', 'accessories', 'head'];

const OUTFIT_LABELS = {
  fullBody: 'Prenda completa',
  upperBody: 'Parte superior',
  lowerBody: 'Parte inferior',
  footwear: 'Calzado',
  outerwear: 'Capa exterior',
  accessories: 'Accesorios',
  head: 'Accesorio de cabeza'
};

const OPTIONAL_PROMPT = '¿Quieres agregar prendas opcionales?';
const YES_NO_KEYBOARD = [['Sí', 'No']];
const STYLE_INSTRUCTIONS_PROMPT = '¿Quieres agregar instrucciones de estilo?';
const STYLE_INSTRUCTIONS_INPUT_PROMPT = 'Ingresa las instrucciones de estilo separadas por punto y coma (;) o por líneas distintas. También puedes escribir "skip" para omitirlas.';

const SKIP_INPUTS = new Set(['skip', 'omitir', 'ninguno', 'ninguna', 'none', 'omito', 'saltar', 'saltear']);
const AFFIRMATIVE_INPUTS = new Set(['si', 'sí', 's', 'yes', 'y']);
const NEGATIVE_INPUTS = new Set(['no', 'n']);

function createOutfitConversationState(botName, botToken) {
  return {
    state: 'OUTFIT_COLLECTING',
    botName,
    botToken,
    outfit: {
      pieces: {},
      useFullBody: null,
      currentPiece: null,
      selectingOptional: false,
      optionalQueue: [...OPTIONAL_OUTFIT_PIECES],
      currentOptionalPiece: null,
      expectingOptionalConfirmation: false,
      styleInstructions: [],
      styleInstructionsPrompted: false,
      expectingStyleInstructionsConfirmation: false,
      collectingStyleInstructions: false
    }
  };
}

function getPendingRequiredPieces(outfitState) {
  const bodyPieces = outfitState.useFullBody === null
    ? ['fullBody', 'upperBody', 'lowerBody']
    : outfitState.useFullBody ? ['fullBody'] : ['upperBody', 'lowerBody'];
  return [...bodyPieces, 'footwear'].filter(key => !outfitState.pieces[key]);
}

function getOutfitPiecePrompt(outfitState) {
  const keys = outfitState.selectingOptional
    ? outfitState.optionalQueue : getPendingRequiredPieces(outfitState);
  const summary = buildOutfitSummary(outfitState.pieces);
  return {
    message: `${summary ? `Guardadas: ${summary}\n\n` : ''}¿Qué parte quieres agregar?`,
    keyboard: [...keys.map(key => [OUTFIT_LABELS[key]]), ...(outfitState.selectingOptional ? [['Listo']] : [])]
  };
}

function isSkip(input) {
  if (!input) {
    return false;
  }
  return SKIP_INPUTS.has(input.trim().toLowerCase());
}

function isAffirmative(input) {
  if (!input) {
    return false;
  }
  return AFFIRMATIVE_INPUTS.has(input.trim().toLowerCase());
}

function isNegative(input) {
  if (!input) {
    return false;
  }
  return NEGATIVE_INPUTS.has(input.trim().toLowerCase());
}

function buildOutfitSummary(pieces) {
  return Object.entries(pieces)
    .filter(([, value]) => Boolean(value))
    .map(([key, value]) => `${OUTFIT_LABELS[key] || key}: ${value}`)
    .join(', ');
}

function normalizeBase64Image(imageString) {
  if (!imageString || typeof imageString !== 'string') {
    return null;
  }
  const trimmed = imageString.trim();
  if (trimmed.startsWith('data:')) {
    const commaIndex = trimmed.indexOf(',');
    if (commaIndex !== -1) {
      return trimmed.substring(commaIndex + 1).trim();
    }
  }
  return trimmed;
}

function createTelegramPhotoPayload(chatId, buffer, caption) {
  const boundary = '---------------------------' + Math.random().toString(16).slice(2);
  const newLine = '\r\n';
  const parts = [];

  parts.push(Buffer.from(`--${boundary}${newLine}Content-Disposition: form-data; name="chat_id"${newLine}${newLine}${chatId}${newLine}`));

  if (caption) {
    parts.push(Buffer.from(`--${boundary}${newLine}Content-Disposition: form-data; name="caption"${newLine}${newLine}${caption}${newLine}`));
  }

  parts.push(Buffer.from(`--${boundary}${newLine}Content-Disposition: form-data; name="photo"; filename="outfit.png"${newLine}Content-Type: image/png${newLine}${newLine}`));
  parts.push(buffer);
  parts.push(Buffer.from(`${newLine}--${boundary}--${newLine}`));

  return {
    body: Buffer.concat(parts),
    headers: {
      'Content-Type': `multipart/form-data; boundary=${boundary}`
    }
  };
}

async function handleOutfitProgress({
  chatId,
  text,
  chatStatesRef,
  sendMessage,
  enqueueJob
}) {
  const conversationState = chatStatesRef[chatId];
  if (!conversationState || conversationState.state !== 'OUTFIT_COLLECTING') {
    return false;
  }
  if (typeof sendMessage !== 'function') {
    throw new Error('sendMessage function is required');
  }
  if (typeof enqueueJob !== 'function') {
    throw new Error('enqueueJob function is required');
  }

  const outfitState = conversationState.outfit;
  const rawInput = (text || '').trim();
  const lowerInput = rawInput.toLowerCase();

  async function promptNextStep() {
    outfitState.currentPiece = null;
    outfitState.currentOptionalPiece = null;
    if (!outfitState.selectingOptional && getPendingRequiredPieces(outfitState).length === 0) {
      outfitState.expectingOptionalConfirmation = true;
      await sendMessage(OPTIONAL_PROMPT, YES_NO_KEYBOARD);
    } else if (outfitState.selectingOptional && outfitState.optionalQueue.length === 0) {
      await finalizeOutfit();
    } else {
      const prompt = getOutfitPiecePrompt(outfitState);
      await sendMessage(prompt.message, prompt.keyboard);
    }
  }

  async function finalizeOutfit({ skipStylePrompt = false } = {}) {
    const filteredPieces = Object.fromEntries(
      Object.entries(outfitState.pieces).filter(([, value]) => Boolean(value))
    );

    const requiredOk = outfitState.useFullBody
      ? Boolean(filteredPieces.fullBody && filteredPieces.footwear)
      : Boolean(filteredPieces.upperBody && filteredPieces.lowerBody && filteredPieces.footwear);

    if (!requiredOk) {
      outfitState.expectingOptionalConfirmation = false;
      outfitState.currentOptionalPiece = null;
      outfitState.selectingOptional = false;
      await promptNextStep();
      return;
    }

    if (!skipStylePrompt && !outfitState.styleInstructionsPrompted) {
      outfitState.styleInstructionsPrompted = true;
      outfitState.expectingStyleInstructionsConfirmation = true;
      await sendMessage(STYLE_INSTRUCTIONS_PROMPT, YES_NO_KEYBOARD);
      return;
    }

    const summary = buildOutfitSummary(filteredPieces);
    delete chatStatesRef[chatId];
    const jobPayload = {
      pieces: filteredPieces,
      summary,
      useFullBody: outfitState.useFullBody
    };
    if (outfitState.styleInstructions.length > 0) {
      jobPayload.userPreferences = {
        styleInstructions: [...outfitState.styleInstructions]
      };
    }
    const queued = await enqueueJob(jobPayload);
    if (queued !== false) await sendMessage(`⏳ Generando atuendo con: ${summary}.`);
  }

  if (outfitState.expectingStyleInstructionsConfirmation) {
    if (isAffirmative(lowerInput)) {
      outfitState.expectingStyleInstructionsConfirmation = false;
      outfitState.collectingStyleInstructions = true;
      await sendMessage(STYLE_INSTRUCTIONS_INPUT_PROMPT);
    } else if (isNegative(lowerInput) || isSkip(lowerInput)) {
      outfitState.expectingStyleInstructionsConfirmation = false;
      outfitState.styleInstructions = [];
      await finalizeOutfit({ skipStylePrompt: true });
    } else {
      await sendMessage('⚠️ Selecciona Sí o No.', YES_NO_KEYBOARD);
    }
    return true;
  }

  if (outfitState.collectingStyleInstructions) {
    if (!rawInput || isSkip(lowerInput)) {
      outfitState.collectingStyleInstructions = false;
      outfitState.styleInstructions = [];
      await finalizeOutfit({ skipStylePrompt: true });
      return true;
    }
    const instructions = rawInput
      .split(/\r?\n|;/)
      .map(instruction => instruction.trim())
      .filter(Boolean);
    if (instructions.length === 0) {
      await sendMessage('⚠️ Ingresa al menos una instrucción de estilo o escribe "skip" para omitirlas.');
      return true;
    }
    outfitState.styleInstructions = instructions;
    outfitState.collectingStyleInstructions = false;
    await finalizeOutfit({ skipStylePrompt: true });
    return true;
  }

  if (outfitState.expectingOptionalConfirmation) {
    if (isAffirmative(lowerInput)) {
      outfitState.expectingOptionalConfirmation = false;
      outfitState.selectingOptional = true;
      await promptNextStep();
    } else if (isNegative(lowerInput) || isSkip(lowerInput)) {
      await finalizeOutfit();
    } else {
      await sendMessage('⚠️ Selecciona Sí o No.', YES_NO_KEYBOARD);
    }
    return true;
  }

  const targetPiece = outfitState.currentOptionalPiece || outfitState.currentPiece;
  if (!targetPiece) {
    if (outfitState.selectingOptional && (lowerInput === 'listo' || isSkip(lowerInput))) {
      await finalizeOutfit();
      return true;
    }
    const availablePieces = outfitState.selectingOptional
      ? outfitState.optionalQueue : getPendingRequiredPieces(outfitState);
    const selectedPiece = availablePieces.find(key => OUTFIT_LABELS[key].toLowerCase() === lowerInput);
    if (!selectedPiece) {
      await promptNextStep();
      return true;
    }
    if (outfitState.selectingOptional) outfitState.currentOptionalPiece = selectedPiece;
    else outfitState.currentPiece = selectedPiece;
    await sendMessage(`Ingresa el código: ${OUTFIT_LABELS[selectedPiece]}.`);
    return true;
  }

  if (!rawInput || isSkip(lowerInput)) {
    if (outfitState.currentOptionalPiece) {
      outfitState.optionalQueue = outfitState.optionalQueue.filter(key => key !== targetPiece);
      await promptNextStep();
    } else {
      await sendMessage(`⚠️ Ingresa un código válido: ${OUTFIT_LABELS[targetPiece]}.`);
    }
    return true;
  }

  outfitState.pieces[targetPiece] = rawInput;
  if (targetPiece === 'fullBody') outfitState.useFullBody = true;
  if (targetPiece === 'upperBody' || targetPiece === 'lowerBody') outfitState.useFullBody = false;
  if (outfitState.currentOptionalPiece) {
    outfitState.optionalQueue = outfitState.optionalQueue.filter(key => key !== targetPiece);
  }
  await promptNextStep();
  return true;
}

module.exports = {
  createOutfitConversationState,
  getOutfitPiecePrompt,
  handleOutfitProgress,
  buildOutfitSummary,
  normalizeBase64Image,
  createTelegramPhotoPayload,
  OUTFIT_LABELS
};
