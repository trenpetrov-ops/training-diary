export function prepareSupplementDoseForPaste(rawDose) {
    if (!rawDose || typeof rawDose !== 'object' || Array.isArray(rawDose)) {
        return rawDose ?? '';
    }

    return {
        ...rawDose,
        taken: false,
        completed: false
    };
}
