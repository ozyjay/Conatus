import { imageTypes, maxImages, maxImageBytes } from '../image-limits.cjs';

/** @param {File} file */
function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new window.FileReader();
    reader.onload = () => resolve({url:String(reader.result), size:file.size});
    reader.onerror = reader.onabort = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function bindPastedImages({draft, preview, notice, composer, render}) {
  let reading;

  function showNotice(message) {
    notice.textContent = message;
    notice.hidden = !message;
  }

  draft.addEventListener('paste', async event => {
    const files = Array.from(event.clipboardData?.files ?? []).filter(file => file.type.startsWith('image/'));
    if (!files.length) return;
    event.preventDefault();
    if (reading) return;
    if (files.some(file => !imageTypes.includes(file.type) || !file.size)) {
      showNotice('Paste a PNG, JPEG or WebP image.');
      return;
    }
    const existingBytes = composer.images.reduce((sum, image) => sum + image.size, 0);
    if (files.length + composer.images.length > maxImages ||
        files.reduce((sum, file) => sum + file.size, existingBytes) > maxImageBytes) {
      showNotice('Attach up to 4 images totalling 5 MiB per message.');
      return;
    }
    const request = {};
    reading = request;
    showNotice('Reading clipboard images…');
    render();
    try {
      const images = await Promise.all(files.map(readImage));
      if (reading !== request) return;
      showNotice('');
      composer.setImages([...composer.images, ...images]);
    } catch {
      if (reading === request) showNotice('Could not read the clipboard images. Try pasting again.');
    } finally {
      if (reading === request) {
        reading = undefined;
        render();
      }
    }
  });

  let rendered;
  return {
    get reading() { return !!reading; },
    clear() {
      reading = undefined;
      showNotice('');
      composer.setImages([]);
    },
    render() {
      if (rendered === composer.images) return;
      rendered = composer.images;
      preview.hidden = !rendered.length;
      preview.replaceChildren(...rendered.map((image, index) => {
        const item = document.createElement('li');
        const thumbnail = document.createElement('img');
        thumbnail.src = image.url;
        thumbnail.alt = 'Pasted image ' + (index + 1);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = '×';
        remove.title = 'Remove image ' + (index + 1);
        remove.setAttribute('aria-label', remove.title);
        remove.onclick = () => {
          showNotice('');
          composer.setImages(composer.images.filter(candidate => candidate !== image));
          draft.focus();
        };
        item.append(thumbnail, remove);
        return item;
      }));
    },
  };
}
