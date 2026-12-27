/* Page logic for login.html — loaded at the end of <body> (extracted from the page's inline script). */
    if (getToken()) {
      window.location.href = 'index.html';
    }

    document.getElementById('passwordToggle').addEventListener('click', function() {
      const passwordInput = document.getElementById('password');
      const show = passwordInput.getAttribute('type') === 'password';
      passwordInput.setAttribute('type', show ? 'text' : 'password');
      this.classList.toggle('is-visible', show);
      this.setAttribute('aria-pressed', String(show));
      this.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
      this.setAttribute('title', show ? 'Скрыть пароль' : 'Показать пароль');
    });

    document.getElementById('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      const username = document.getElementById('username').value;
      const password = document.getElementById('password').value;
      const errorMsg = document.getElementById('errorMsg');

      errorMsg.textContent = '';
      errorMsg.classList.add('hidden');

      if (!username.trim() || !password.trim()) {
        errorMsg.textContent = 'Пожалуйста, заполните все поля';
        errorMsg.classList.remove('hidden');
        return;
      }

      await formUtils.disableDuring(form, async () => {
        try {
          const success = await login(username, password);
          if (success) {
            const submitBtn = document.getElementById('submitBtn');
            submitBtn.textContent = 'Успешно!';
            setTimeout(() => { window.location.href = 'index.html'; }, 500);
          } else {
            errorMsg.textContent = 'Неверный логин или пароль';
            errorMsg.classList.remove('hidden');
          }
        } catch (error) {
          console.error('Login error:', error);
          errorMsg.textContent = 'Ошибка входа. Пожалуйста, попробуйте позже.';
          errorMsg.classList.remove('hidden');
        }
      }, { text: 'Вход...' });
    });

    document.addEventListener('DOMContentLoaded', () => {
      document.getElementById('username').focus();
    });

    document.getElementById('username').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        document.getElementById('password').focus();
      }
    });

    document.getElementById('password').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        document.getElementById('loginForm').dispatchEvent(new Event('submit'));
      }
    });
  