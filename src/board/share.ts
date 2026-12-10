/** A clipboard denial leaves the chosen capability visible for manual copying. */
export function bindBoardShare(container: HTMLElement, getViewLink: () => Promise<string>, signal: AbortSignal): void {
  const toggle = container.querySelector<HTMLButtonElement>('#share-board')!;
  const options = container.querySelector<HTMLElement>('#share-options')!;
  const view = container.querySelector<HTMLButtonElement>('#copy-view-link')!;
  const edit = container.querySelector<HTMLButtonElement>('#copy-edit-link')!;
  const manual = container.querySelector<HTMLInputElement>('#share-link')!;
  const message = container.querySelector<HTMLOutputElement>('#share-message')!;
  let viewLink: Promise<string> | undefined;
  let attempt = 0;

  function show(open: boolean) {
    attempt++;
    options.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    message.value = '';
    manual.hidden = true;
    manual.value = '';
    if (open) view.focus();
  }

  async function copyLink(kind: 'view' | 'edit') {
    const current = ++attempt;
    manual.hidden = true;
    message.value = '';
    const link = kind === 'edit' ? Promise.resolve(location.origin + location.pathname)
      : viewLink ??= getViewLink().catch(error => { viewLink = undefined; throw error; });
    try {
      // Safari requires the clipboard request itself to start during the click gesture.
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': link.then(text => new Blob([text], { type: 'text/plain' })) })]);
      } else {
        await navigator.clipboard.writeText(await link);
      }
      if (current === attempt) message.value = kind === 'view' ? 'View link copied' : 'Edit link copied';
    } catch {
      try {
        const url = await link;
        if (current !== attempt) return;
        manual.value = url;
        manual.hidden = false;
        manual.focus();
        manual.select();
        message.value = 'Copy the selected link';
      } catch {
        if (current === attempt) message.value = 'Couldn’t get the view link. Try again.';
      }
    }
  }
  toggle.addEventListener('click', () => show(Boolean(options.hidden)), { signal });
  edit.addEventListener('click', () => void copyLink('edit'), { signal });
  view.addEventListener('click', () => void copyLink('view'), { signal });
  container.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key !== 'Escape' || options.hidden) return;
    show(false);
    toggle.focus();
  }, { signal });
  container.addEventListener('keyup', event => event.stopPropagation(), { signal });
  document.addEventListener('pointerdown', event => {
    if (!options.hidden && !container.contains(event.target as Node)) show(false);
  }, { signal });
  container.addEventListener('focusout', event => {
    if (!options.hidden && !container.contains(event.relatedTarget as Node | null)) show(false);
  }, { signal });
}
