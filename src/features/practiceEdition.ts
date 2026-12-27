// Stable for the frozen wording of an option within its edition, independent
// of display position. Avoid including option labels in pre-decision exports.
// Use only published text, never learner responses. Tests enforce uniqueness.
export function questionId(materialId: string, step: number) {
  return materialId + (step === 0 ? '/first' : '/follow');
}

export function optionId(materialId: string, step: number, optionText: string) {
  let hash = 2166136261;
  for (let i = 0; i < optionText.length; i++) {
    hash = Math.imul(hash ^ optionText.charCodeAt(i), 16777619);
  }
  return questionId(materialId, step) + '/' + (hash >>> 0).toString(36);
}
