import {
    applyOfflineMediaSource,
    bindPendingMediaUrlsToTarget,
    closeSupportPage,
    createElement,
    deleteUserFirebaseStorageFileByDownloadUrl,
    discardPendingMediaDraftUrls,
    flushPendingMediaUploadQueue,
    getSupportContextSnapshot,
    isOfflineModeActive,
    openMediaFullScreen,
    setSupportPageBeforeCloseHandler,
    showToast,
    submitSupportTicket,
    uploadUserMediaFileOrQueueWithProgress
} from '../script.js';
import { openImageMediaPicker } from '../media-picker.js';

const SUPPORT_CATEGORIES = [
    { id: 'bug', label: 'Ошибка' },
    { id: 'question', label: 'Вопрос' },
    { id: 'account', label: 'Аккаунт' },
    { id: 'billing', label: 'Оплата' },
    { id: 'idea', label: 'Идея' }
];

const MAX_SUPPORT_ATTACHMENTS = 3;
const SUPPORT_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i;

function isSupportedSupportImage(file) {
    if (!file) return false;
    const mimeType = String(file.type || '').toLowerCase();
    if (mimeType.startsWith('image/')) return true;
    if (mimeType) return false;
    return SUPPORT_IMAGE_EXTENSIONS.test(String(file.name || ''));
}

function isPendingSupportMediaUrl(url) {
    return String(url || '').trim().startsWith('local-media://');
}

function cleanupSupportAttachment(url) {
    const normalized = String(url || '').trim();
    if (!normalized) return;

    const task = isPendingSupportMediaUrl(normalized)
        ? discardPendingMediaDraftUrls([normalized])
        : deleteUserFirebaseStorageFileByDownloadUrl(normalized);

    void Promise.resolve(task).catch((error) => {
        console.warn('[support] attachment cleanup failed:', error);
    });
}

function getCategoryLabel(categoryId) {
    return SUPPORT_CATEGORIES.find((item) => item.id === categoryId)?.label || 'Вопрос';
}

function createSupportInfoRow(label, value) {
    const row = createElement('div', 'support-info-row');
    row.append(
        createElement('span', 'support-info-row__label', label),
        createElement('span', 'support-info-row__value', value || 'Не выбрано')
    );
    return row;
}

function renderSupportAttachmentGrid(grid, attachments, onRemove) {
    grid.innerHTML = '';

    attachments.forEach((attachment) => {
        const item = createElement('div', 'support-attachment');
        const img = document.createElement('img');
        img.alt = 'Скриншот обращения';
        applyOfflineMediaSource(img, attachment.url, 'photo');

        const removeBtn = createElement('button', 'support-attachment__remove');
        removeBtn.type = 'button';
        removeBtn.setAttribute('aria-label', 'Удалить скриншот');
        removeBtn.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"><path fill="currentColor" d="m12 10.586l4.95-4.95l1.414 1.414l-4.95 4.95l4.95 4.95l-1.414 1.414l-4.95-4.95l-4.95 4.95l-1.414-1.414l4.95-4.95l-4.95-4.95L7.05 5.636z"/></svg>
        `;
        removeBtn.addEventListener('click', (event) => {
            event.stopPropagation();
            onRemove(attachment.id);
        });

        item.addEventListener('click', () => {
            openMediaFullScreen(attachment.url, 'photo');
        });

        item.append(img, removeBtn);
        grid.appendChild(item);
    });
}

export function renderSupportPage() {
    const root = document.getElementById('root');
    const context = getSupportContextSnapshot();
    const page = createElement('div', 'support-page');
    let selectedCategory = 'bug';
    let attachments = [];
    let submitting = false;
    let submitted = false;
    let disposed = false;

    const cleanupDraftAttachments = () => {
        disposed = true;
        if (submitted) return;
        attachments.forEach((item) => cleanupSupportAttachment(item.url));
    };
    setSupportPageBeforeCloseHandler(cleanupDraftAttachments);

    const hero = createElement('section', 'support-hero');
    const heroIcon = createElement('div', 'support-hero__icon');
    heroIcon.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 24 24"><path fill="currentColor" d="M4 20q-.825 0-1.412-.587T2 18V6q0-.825.588-1.412T4 4h16q.825 0 1.413.588T22 6v12q0 .825-.587 1.413T20 20zm8-7l8-5V6l-8 5l-8-5v2z"/></svg>
    `;
    const heroText = createElement('div', 'support-hero__text');
    heroText.append(
        createElement('h2', 'support-title', 'Поддержка'),
        createElement('p', 'support-subtitle', 'Опишите, что произошло. Обращение сохранится в приложении и отправится, как только будет связь.')
    );
    hero.append(heroIcon, heroText);

    const form = createElement('form', 'support-form');

    const categoryCard = createElement('section', 'support-card');
    categoryCard.appendChild(createElement('div', 'support-card__title', 'Тип обращения'));
    const categoryGrid = createElement('div', 'support-category-grid');
    SUPPORT_CATEGORIES.forEach((category) => {
        const btn = createElement('button', 'support-category-btn');
        btn.type = 'button';
        btn.textContent = category.label;
        btn.classList.toggle('active', category.id === selectedCategory);
        btn.addEventListener('click', () => {
            selectedCategory = category.id;
            categoryGrid.querySelectorAll('.support-category-btn').forEach((item) => {
                item.classList.toggle('active', item === btn);
            });
        });
        categoryGrid.appendChild(btn);
    });
    categoryCard.appendChild(categoryGrid);

    const messageCard = createElement('section', 'support-card');
    messageCard.appendChild(createElement('div', 'support-card__title', 'Сообщение'));

    const subjectInput = createElement('input', 'support-input');
    subjectInput.type = 'text';
    subjectInput.maxLength = 90;
    subjectInput.placeholder = 'Коротко: что случилось';

    const messageInput = createElement('textarea', 'support-textarea');
    messageInput.rows = 7;
    messageInput.maxLength = 1600;
    messageInput.placeholder = 'Напишите, на какой странице это произошло, что нажали и что ожидали увидеть.';

    const emailInput = createElement('input', 'support-input');
    emailInput.type = 'email';
    emailInput.placeholder = 'Email для ответа';
    emailInput.value = context.user?.email || '';

    messageCard.append(subjectInput, messageInput, emailInput);

    const attachmentsCard = createElement('section', 'support-card support-card--attachments');
    const attachmentsTitle = createElement('div', 'support-card__title', 'Скриншоты');
    const attachmentsHint = createElement('p', 'support-card__hint', 'Можно добавить до 3 фото. Если связи нет, скриншоты встанут в локальную очередь.');
    const attachmentGrid = createElement('div', 'support-attachments-grid');
    const attachProgress = createElement('div', 'support-upload-progress');
    attachProgress.hidden = true;

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.hidden = true;

    const attachBtn = createElement('button', 'btn btn-secondary support-attach-btn modal-button-press-ready');
    attachBtn.type = 'button';
    attachBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24"><path fill="currentColor" d="M19 3H5q-.825 0-1.412.588T3 5v14q0 .825.588 1.413T5 21h14q.825 0 1.413-.587T21 19V5q0-.825-.587-1.412T19 3M5 19V5h14v14zm2-2h10l-3.4-4.5l-2.6 3.35l-1.85-2.35z"/></svg>
        <span>Добавить скриншот</span>
    `;
    attachBtn.addEventListener('click', async (event) => {
        if (attachments.length >= MAX_SUPPORT_ATTACHMENTS) {
            showToast('Можно добавить до 3 скриншотов');
            return;
        }
        const [file] = await openImageMediaPicker({
            anchorElement: event.currentTarget,
            title: 'Скриншот обращения',
            subtitle: 'Сделайте снимок или выберите изображение из галереи.'
        });
        await handleSupportAttachmentFile(file);
    });

    const handleSupportAttachmentFile = async (file) => {
        if (!file) return;
        if (!isSupportedSupportImage(file)) {
            showToast('Можно добавить только изображение');
            return;
        }

        attachBtn.disabled = true;
        attachProgress.hidden = false;
        attachProgress.textContent = 'Подготовка фото...';

        try {
            const url = await uploadUserMediaFileOrQueueWithProgress(file, 'support', (progress) => {
                attachProgress.textContent = `Загрузка фото: ${Math.max(1, Math.min(100, Number(progress) || 1))}%`;
            });
            if (disposed) {
                cleanupSupportAttachment(url);
                return;
            }

            attachments = attachments.concat({
                id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
                url,
                name: file.name || '',
                type: 'photo',
                createdAtMs: Date.now()
            }).slice(0, MAX_SUPPORT_ATTACHMENTS);

            renderSupportAttachmentGrid(attachmentGrid, attachments, removeAttachment);
            attachBtn.hidden = attachments.length >= MAX_SUPPORT_ATTACHMENTS;
            showToast(isOfflineModeActive() ? 'Скриншот сохранен в очередь' : 'Скриншот добавлен');
        } catch (error) {
            console.error('[support] attachment upload failed:', error);
            showToast('Не удалось добавить скриншот');
        } finally {
            attachBtn.disabled = false;
            attachProgress.hidden = true;
        }
    };

    fileInput.addEventListener('change', async () => {
        await handleSupportAttachmentFile(fileInput.files?.[0]);
        fileInput.value = '';
    });

    const removeAttachment = (attachmentId) => {
        const removed = attachments.find((item) => item.id === attachmentId);
        attachments = attachments.filter((item) => item.id !== attachmentId);
        cleanupSupportAttachment(removed?.url);
        renderSupportAttachmentGrid(attachmentGrid, attachments, removeAttachment);
        attachBtn.hidden = attachments.length >= MAX_SUPPORT_ATTACHMENTS;
    };

    attachmentsCard.append(attachmentsTitle, attachmentsHint, attachmentGrid, attachBtn, attachProgress, fileInput);

    const contextCard = createElement('section', 'support-card support-card--context');
    contextCard.appendChild(createElement('div', 'support-card__title', 'Контекст отправится автоматически'));
    const info = createElement('div', 'support-info-list');
    info.append(
        createSupportInfoRow('Режим', context.app?.modeLabel),
        createSupportInfoRow('Страница', context.app?.pageLabel),
        createSupportInfoRow('Цикл', context.selection?.cycleName),
        createSupportInfoRow('Клиент', context.selection?.clientName)
    );
    contextCard.appendChild(info);

    const actions = createElement('div', 'support-actions');
    const cancelBtn = createElement('button', 'btn btn-outline support-cancel-btn modal-button-press-ready', 'Назад');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeSupportPage);

    const submitBtn = createElement('button', 'btn btn-primary support-submit-btn modal-button-press-ready', 'Отправить');
    submitBtn.type = 'submit';
    actions.append(cancelBtn, submitBtn);

    form.append(categoryCard, messageCard, attachmentsCard, contextCard, actions);
    page.append(hero, form);
    root.appendChild(page);

    renderSupportAttachmentGrid(attachmentGrid, attachments, removeAttachment);

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (submitting) return;

        const subject = subjectInput.value.trim();
        const message = messageInput.value.trim();
        const contactEmail = emailInput.value.trim();

        if (message.length < 8) {
            showToast('Напишите чуть подробнее, что произошло');
            messageInput.focus();
            return;
        }

        submitting = true;
        submitBtn.disabled = true;
        submitBtn.textContent = 'Сохраняю...';

        const now = new Date();
        const payload = {
            status: 'new',
            source: 'ios-app',
            category: selectedCategory,
            categoryLabel: getCategoryLabel(selectedCategory),
            subject: subject || getCategoryLabel(selectedCategory),
            message,
            contactEmail,
            attachments: attachments.map((item) => ({
                url: item.url,
                type: item.type || 'photo',
                name: item.name || '',
                createdAtMs: item.createdAtMs || Date.now()
            })),
            user: context.user,
            app: context.app,
            selection: context.selection,
            diagnostics: context.diagnostics,
            createdAtIso: now.toISOString(),
            createdAtMs: now.getTime(),
            updatedAtMs: now.getTime()
        };

        try {
            const ticketRef = await submitSupportTicket(payload);
            const pendingUrls = attachments
                .map((item) => item.url)
                .filter((url) => isPendingSupportMediaUrl(url));

            if (ticketRef?.path && pendingUrls.length) {
                await bindPendingMediaUrlsToTarget(pendingUrls, {
                    type: 'support-ticket-attachment',
                    docPath: ticketRef.path
                });
                void flushPendingMediaUploadQueue();
            }

            showToast(isOfflineModeActive()
                ? 'Обращение сохранено и отправится при интернете'
                : 'Обращение отправлено');
            submitted = true;
            setSupportPageBeforeCloseHandler(null);
            closeSupportPage();
        } catch (error) {
            console.error('[support] submit failed:', error);
            showToast('Не удалось сохранить обращение');
            submitBtn.disabled = false;
            submitBtn.textContent = 'Отправить';
            submitting = false;
        }
    });
}
