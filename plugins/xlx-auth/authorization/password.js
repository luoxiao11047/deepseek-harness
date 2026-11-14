const password = document.querySelector('#account-password')
const toggle = document.querySelector('#toggle-password')

toggle.addEventListener('click', () => {
  const show = password.type === 'password'
  password.type = show ? 'text' : 'password'
  toggle.setAttribute('aria-pressed', String(show))
  toggle.setAttribute('aria-label', show ? '隐藏密码' : '显示密码')
})
