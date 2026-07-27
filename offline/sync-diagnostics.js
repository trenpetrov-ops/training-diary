function pluralize(count, one, few, many) {
    const value = Math.abs(Number(count) || 0) % 100;
    const tail = value % 10;
    if (value > 10 && value < 20) return many;
    if (tail === 1) return one;
    if (tail >= 2 && tail <= 4) return few;
    return many;
}

export function buildSyncDiagnosticsSnapshot(options = {}) {
    const firestore = options.firestore || {};
    const dataRecords = Array.isArray(options.dataRecords) ? options.dataRecords : [];
    const mediaRecords = Array.isArray(options.mediaRecords) ? options.mediaRecords : [];
    const online = options.online !== false;

    const quarantinedDataCount = dataRecords.filter((record) => record?.status === 'quarantined').length;
    const quarantinedMediaCount = mediaRecords.filter((record) => record?.status === 'quarantined').length;
    const activeDataRecords = dataRecords.filter((record) => record?.status !== 'quarantined');
    const activeMediaRecords = mediaRecords.filter((record) => record?.status !== 'quarantined');
    const dataRetryCount = activeDataRecords.filter((record) => (
        record?.retryable === true
        && Number(record?.nextRetryAt || 0) > 0
        && String(record?.lastError || '').trim()
    )).length;
    const queuedDataErrorCount = activeDataRecords.filter((record) => (
        record?.retryable !== true
        && String(record?.lastError || '').trim()
    )).length;
    const mediaUploadingCount = activeMediaRecords.filter((record) => record?.status === 'uploading').length;
    const directMediaUploadCount = Math.max(0, Number(options.directMediaUploadCount) || 0);
    const mediaErrorCount = activeMediaRecords.filter((record) => String(record?.lastError || '').trim()).length;
    const directWriteCount = Math.max(0, Number(firestore.pendingWrites) || 0);
    const dataPendingCount = activeDataRecords.length + directWriteCount;
    const dataErrorCount = queuedDataErrorCount + (firestore.lastError ? 1 : 0);
    const mediaPendingCount = activeMediaRecords.length;
    const quarantinedCount = quarantinedDataCount + quarantinedMediaCount;
    const lastError = activeMediaRecords.find((record) => String(record?.lastError || '').trim())?.lastError
        || activeDataRecords.find((record) => (
            record?.retryable !== true && String(record?.lastError || '').trim()
        ))?.lastError
        || activeDataRecords.find((record) => String(record?.lastError || '').trim())?.lastError
        || firestore.lastError?.message
        || '';

    return {
        online,
        directWriteCount,
        dataPendingCount,
        dataErrorCount,
        dataRetryCount,
        mediaPendingCount,
        mediaUploadingCount: mediaUploadingCount + directMediaUploadCount,
        mediaErrorCount,
        quarantinedDataCount,
        quarantinedMediaCount,
        quarantinedCount,
        lastError: String(lastError || '').trim(),
        hasPending: dataPendingCount + mediaPendingCount > 0,
        hasError: dataErrorCount + mediaErrorCount > 0
    };
}

export function buildBottomSyncMessages(snapshot = {}, trialText = '') {
    const transient = [];
    if (Number(snapshot.mediaUploadingCount) > 0) {
        transient.push('Загружаем фото…');
    } else if (
        snapshot.online !== false
        && (Number(snapshot.directWriteCount) > 0 || Number(snapshot.dataPendingCount) > 0)
        && Number(snapshot.dataErrorCount) === 0
        && Number(snapshot.dataRetryCount) === 0
    ) {
        transient.push('Сохраняем изменения…');
    }

    if (transient.length) {
        return { transient: true, messages: transient };
    }

    const messages = [];
    if (snapshot.online === false) {
        messages.push('Нет сети');
    }
    if (Number(snapshot.dataPendingCount) > 0) {
        const count = Number(snapshot.dataPendingCount);
        messages.push(`В очереди ${count} ${pluralize(count, 'изменение', 'изменения', 'изменений')}`);
    }
    if (Number(snapshot.mediaPendingCount) > 0) {
        const count = Number(snapshot.mediaPendingCount);
        messages.push(`В очереди ${count} ${pluralize(count, 'фото', 'фото', 'фото')}`);
    }
    if (Number(snapshot.dataRetryCount) > 0) {
        messages.push(`Повторим автоматически: ${Number(snapshot.dataRetryCount)}`);
    }
    if (Number(snapshot.mediaErrorCount) > 0) {
        messages.push(snapshot.mediaErrorCount === 1
            ? 'Не удалось загрузить фото'
            : `Не загружено фото: ${snapshot.mediaErrorCount}`);
    } else if (Number(snapshot.dataErrorCount) > 0 || snapshot.hasError) {
        messages.push('Ошибка сохранения изменений');
    }

    if (Number(snapshot.quarantinedCount) > 0) {
        const count = Number(snapshot.quarantinedCount);
        messages.push(
            `Требует проверки: ${count} ${pluralize(count, 'изменение', 'изменения', 'изменений')}`
        );
    }

    const normalizedTrial = String(trialText || '').trim();
    if (normalizedTrial) messages.push(normalizedTrial);
    return { transient: false, messages };
}
