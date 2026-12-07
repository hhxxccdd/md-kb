// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { EditorState } from '@codemirror/state';
import { afterEach, expect, it, vi } from 'vitest';
import MyMdEditor from '../../src/features/editor/components/MyMdEditor.vue';

vi.mock('../../src/features/documents/api/documents', () => ({ uploadImage: vi.fn() }));
vi.mock('@vavt/v3-extension', () => ({
  Emoji: { props: { emojis: { default: [] } } }, ExportPDF: {},
}));
const wrappers: ReturnType<typeof mount>[] = [];
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));

function editor(doc = '前缀原文后缀') {
  // The third party editor shell is stubbed; replacement logic is the real Vue component.
  const view = {
    state: EditorState.create({ doc }),
    dispatch: vi.fn(function (this: { state: EditorState }, spec) {
      this.state = this.state.update(spec).state;
    }),
  };
  const wrapper = mount(MyMdEditor, { global: { stubs: {
    MdEditorV3: defineComponent({ setup(_, { expose }) {
      expose({ getEditorView: () => view, togglePreview: vi.fn(), togglePreviewOnly: vi.fn() });
      return () => h('div');
    } }),
  } } });
  wrappers.push(wrapper);
  return { view, replace: (wrapper.vm as any).replaceRange as (from: number, to: number, expected: string, replacement: string) => boolean };
}

it('accepts matching text and changes only the intended range', () => {
  const { view, replace } = editor();
  expect(replace(2, 4, '原文', '润色结果')).toBe(true);
  expect(view.state.doc.toString()).toBe('前缀润色结果后缀');
  expect(view.dispatch).toHaveBeenCalledTimes(1);
});

it('rejects a stale candidate even when the range remains valid', () => {
  const { view, replace } = editor('前缀新文后缀');
  expect(replace(2, 4, '原文', '旧候选稿')).toBe(false);
  expect(view.dispatch).not.toHaveBeenCalled();
  expect(view.state.doc.toString()).toBe('前缀新文后缀');
});

it.each([[-1, 2], [4, 2], [0, 99]])('rejects invalid range %i..%i without dispatching', (from, to) => {
  const { view, replace } = editor();
  expect(replace(from, to, '原文', '候选稿')).toBe(false);
  expect(view.dispatch).not.toHaveBeenCalled();
});
