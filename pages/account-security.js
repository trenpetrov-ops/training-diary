import {
    changeCurrentUserPassword,
    closeAccountSecurityPage,
    createElement,
    getAuthActionErrorMessage,
    getCurrentUserEmail,
    isOfflineModeActive,
    sendPasswordResetLink,
    showToast
} from '../script.js';

const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_RESET_SENT_MESSAGE = 'Если аккаунт с таким email существует, письмо отправлено';

function createSecurityIcon(type) {
    const icon = createElement('div', 'account-security-card__icon');
    icon.innerHTML = type === 'mail'
        ? `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24"><path fill="currentColor" d="M4 20q-.825 0-1.412-.587T2 18V6q0-.825.588-1.412T4 4h16q.825 0 1.413.588T22 6v12q0 .825-.587 1.413T20 20zm8-7l8-5V6l-8 5l-8-5v2z"/></svg>`
        : `<svg xmlns="http://www.w3.org/2000/svg" width="27" height="27" viewBox="0 0 24 24"><path fill="currentColor" d="M7 14q-.825 0-1.412-.587T5 12t.588-1.412T7 10t1.413.588T9 12t-.587 1.413T7 14m0 4q-2.5 0-4.25-1.75T1 12t1.75-4.25T7 6q1.675 0 3.038.825T12.2 9H21l3 3l-4.5 4.5l-2-1.5l-2 1.5l-2.125-1.5H12.2q-.8 1.35-2.162 2.175T7 18m0-2q1.4 0 2.463-.85T10.875 13H14l1.45 1.025L17.5 12.5l1.775 1.375L21.15 12l-1-1H10.875q-.35-1.3-1.412-2.15T7 8q-1.65 0-2.825 1.175T3 12t1.175 2.825T7 16"/></svg>`;
    return icon;
}

function setButtonBusy(button, busy, busyText, idleText) {
    if (!button) return;
    button.disabled = Boolean(busy);
    button.textContent = busy ? busyText : idleText;
    button.setAttribute('aria-busy', busy ? 'true' : 'false');
}

export function renderAccountSecurityPage() {
    const root = document.getElementById('root');
    const email = getCurrentUserEmail();
    const page = createElement('div', 'account-security-page');

    const hero = createElement('section', 'account-security-hero');
    hero.append(
        createSecurityIcon('key'),
        createElement('div', 'account-security-hero__text')
    );
    hero.querySelector('.account-security-hero__text').append(
        createElement('h2', 'account-security-title', 'Смена пароля'),
        createElement('p', 'account-security-subtitle', 'Выберите способ: сменить пароль прямо в приложении или получить письмо для восстановления.')
    );

    const directCard = createElement('section', 'account-security-card');
    const directHeader = createElement('div', 'account-security-card__header');
    const directHeaderText = createElement('div', 'account-security-card__header-text');
    directHeaderText.append(
        createElement('h3', 'account-security-card__title', 'Сменить в приложении'),
        createElement('p', 'account-security-card__hint', 'Нужно указать текущий пароль. Это защита от случайной смены пароля на открытом телефоне.')
    );
    directHeader.append(createSecurityIcon('key'), directHeaderText);

    const currentPasswordInput = createElement('input', 'support-input account-security-input');
    currentPasswordInput.type = 'password';
    currentPasswordInput.placeholder = 'Текущий пароль';
    currentPasswordInput.autocomplete = 'current-password';

    const nextPasswordInput = createElement('input', 'support-input account-security-input');
    nextPasswordInput.type = 'password';
    nextPasswordInput.placeholder = 'Новый пароль';
    nextPasswordInput.autocomplete = 'new-password';

    const repeatPasswordInput = createElement('input', 'support-input account-security-input');
    repeatPasswordInput.type = 'password';
    repeatPasswordInput.placeholder = 'Повторите новый пароль';
    repeatPasswordInput.autocomplete = 'new-password';

    const changeBtn = createElement('button', 'btn btn-primary account-security-submit modal-button-press-ready', 'Сменить пароль');
    changeBtn.type = 'button';
    changeBtn.addEventListener('click', async () => {
        if (isOfflineModeActive()) {
            showToast('Для смены пароля нужен интернет');
            return;
        }

        const currentPassword = currentPasswordInput.value;
        const nextPassword = nextPasswordInput.value;
        const repeatPassword = repeatPasswordInput.value;

        if (!currentPassword || !nextPassword || !repeatPassword) {
            showToast('Заполните все поля');
            return;
        }
        if (nextPassword.length < PASSWORD_MIN_LENGTH) {
            showToast(`Новый пароль должен быть не короче ${PASSWORD_MIN_LENGTH} символов`);
            return;
        }
        if (nextPassword !== repeatPassword) {
            showToast('Новые пароли не совпадают');
            return;
        }

        setButtonBusy(changeBtn, true, 'Меняю...', 'Сменить пароль');
        try {
            await changeCurrentUserPassword(currentPassword, nextPassword);
            showToast('Пароль изменен');
            closeAccountSecurityPage();
        } catch (error) {
            console.error('[account-security] password change failed:', error);
            showToast(getAuthActionErrorMessage(error, 'Не удалось сменить пароль'));
            setButtonBusy(changeBtn, false, 'Меняю...', 'Сменить пароль');
        }
    });

    directCard.append(directHeader, currentPasswordInput, nextPasswordInput, repeatPasswordInput, changeBtn);

    const mailCard = createElement('section', 'account-security-card account-security-card--mail');
    const mailHeader = createElement('div', 'account-security-card__header');
    const mailHeaderText = createElement('div', 'account-security-card__header-text');
    mailHeaderText.append(
        createElement('h3', 'account-security-card__title', 'Сменить через письмо'),
        createElement('p', 'account-security-card__hint', 'Подойдет, если текущий пароль не помните. Мы отправим ссылку на email аккаунта.')
    );
    mailHeader.append(createSecurityIcon('mail'), mailHeaderText);

    const emailBox = createElement('div', 'account-security-email-box', email || 'Email аккаунта не найден');
    const mailBtn = createElement('button', 'btn btn-secondary account-security-submit modal-button-press-ready', 'Отправить письмо');
    mailBtn.type = 'button';
    mailBtn.addEventListener('click', async () => {
        if (isOfflineModeActive()) {
            showToast('Для отправки письма нужен интернет');
            return;
        }

        setButtonBusy(mailBtn, true, 'Отправляю...', 'Отправить письмо');
        try {
            await sendPasswordResetLink(email);
            showToast(PASSWORD_RESET_SENT_MESSAGE);
            closeAccountSecurityPage();
        } catch (error) {
            console.error('[account-security] password reset email failed:', error);
            if (error?.code === 'auth/user-not-found') {
                showToast(PASSWORD_RESET_SENT_MESSAGE);
                closeAccountSecurityPage();
                return;
            }
            showToast(getAuthActionErrorMessage(error, 'Не удалось отправить письмо'));
            setButtonBusy(mailBtn, false, 'Отправляю...', 'Отправить письмо');
        }
    });

    mailCard.append(mailHeader, emailBox, mailBtn);

    const cancelBtn = createElement('button', 'btn btn-outline account-security-cancel modal-button-press-ready', 'Назад');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeAccountSecurityPage);

    page.append(hero, directCard, mailCard, cancelBtn);
    root.appendChild(page);
}
