export async function appendMedia(state, media, save) {
  state.media.push(media);
  try {
    await save();
  } catch (error) {
    state.media.pop();
    throw error;
  }
}

export async function updateSettings(state, input, save) {
  let times = state.times;
  if (Object.hasOwn(input, 'times')) {
    if (!Array.isArray(input.times) || input.times.length > 10 || !input.times.every(time => typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time))) throw new Error('Horários inválidos');
    times = [...new Set(input.times)].sort();
  }
  const previous = { paused: state.paused, times: state.times };
  state.paused = typeof input.paused === 'boolean' ? input.paused : state.paused;
  state.times = times;
  try {
    await save();
  } catch (error) {
    state.paused = previous.paused;
    state.times = previous.times;
    throw error;
  }
  return { paused: state.paused, times: state.times };
}
