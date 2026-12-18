import './dialog-close.css';

export function dialogClose(dismiss: () => void): HTMLButtonElement {
 const button = document.createElement('button');
 button.type = 'button';
 button.className = 'dialog-close';
 button.title = 'Close dialog';
 button.setAttribute('aria-label', button.title);
 button.textContent = '×';
 button.onclick = dismiss;
 return button;
}
