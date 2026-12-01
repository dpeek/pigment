import './style.css';
import { scene } from './example-scene';
import { createRenderer } from './renderer';
import { createEditor } from './editor/editor';
import { arrangementIcons, propertyIcons, toolbarIcons } from './icons';

function showError(error: unknown): void {
  console.error(error);
  const message = document.querySelector<HTMLParagraphElement>('#error')!;
  message.textContent = error instanceof Error ? error.message : String(error);
  message.hidden = false;
}

async function start(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#canvas')!;
  let frameId = 0;
  let stopped = false;

  function stop(): void {
    stopped = true;
    cancelAnimationFrame(frameId);
  }

  const renderer = await createRenderer(canvas, (error) => {
    stop();
    showError(error);
  }, [...Object.values(toolbarIcons), ...Object.values(propertyIcons), ...Object.values(arrangementIcons)]);
  const editor = createEditor(canvas, scene);

  function frame(): void {
    if (stopped) return;

    try {
      renderer.render(editor.scene, editor.overlay, editor.camera);
    } catch (error) {
      stop();
      showError(error);
      return;
    }

    frameId = requestAnimationFrame(frame);
  }

  import.meta.hot?.dispose(() => {
    stop();
    editor.destroy();
    renderer.destroy();
  });

  frame();
}

start().catch(showError);
