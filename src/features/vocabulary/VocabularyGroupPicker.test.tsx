import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { VocabularyGroupPicker } from './VocabularyGroupPicker';
vi.mock('../../domain/vocabulary/catalog',()=>({VOCABULARY_CATALOG:{entries:[],books:[{id:'b',title:'Book'}],units:[{id:'c1',bookId:'b',title:'First',kind:'chapter'},{id:'c2',bookId:'b',title:'Second',kind:'chapter'},{id:'g1',bookId:'b',parentId:'c1',title:'River',kind:'group'},{id:'g2',bookId:'b',parentId:'c2',title:'Mountain',kind:'group'}],memberships:[{bookId:'b',unitId:'g1',entryId:'one'},{bookId:'b',unitId:'g2',entryId:'two'}]}}));
vi.mock('../../domain/vocabulary/selection',()=>({buildUnitPracticeQueue:()=>({eligibleWords:1})}));
afterEach(cleanup);
Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(){this.setAttribute('open','');}});
test('search crosses the current chapter and exposes mobile results',()=>{
render(<VocabularyGroupPicker state={{}} bookId='b' currentUnitId='g1' onSelect={vi.fn()} onClose={vi.fn()}/>);
fireEvent.change(screen.getByRole('textbox'),{target:{value:'Mountain'}});
expect(screen.getByRole('button',{name:/Mountain/})).toBeInTheDocument();
expect(document.querySelector('.vocabulary-picker-columns')).toHaveClass('has-chapter');
fireEvent.click(screen.getByRole('button',{name:'All chapters'}));expect(screen.getByRole('button',{name:'All chapters'})).toHaveAttribute('aria-pressed','true');
});

test('dialog closes on backdrop click and non-composing cancel/Escape, while guarding IME composition',()=>{
  const onClose=vi.fn();
  const view=render(<VocabularyGroupPicker state={{}} bookId='b' currentUnitId='g1' onSelect={vi.fn()} onClose={onClose}/>);
  const dialog=view.container.querySelector('dialog')!;
  const input=screen.getByRole('textbox');

  // Clicking inside dialog content does not close.
  fireEvent.click(input);
  expect(onClose).not.toHaveBeenCalled();

  // Clicking inside dialog padding/box when getBoundingClientRect is non-zero does not close.
  vi.spyOn(dialog,'getBoundingClientRect').mockReturnValue({left:100,top:100,right:500,bottom:500,width:400,height:400,x:100,y:100,toJSON:()=>({})});
  fireEvent.click(dialog,{clientX:110,clientY:110});
  expect(onClose).not.toHaveBeenCalled();

  // IME composition suppresses Escape/cancel.
  fireEvent.compositionStart(input);
  fireEvent.keyDown(input,{key:'Escape',keyCode:229});
  fireEvent(dialog,new Event('cancel',{cancelable:true}));
  expect(onClose).not.toHaveBeenCalled();

  fireEvent.compositionEnd(input);
  fireEvent.keyDown(input,{key:'Escape',isComposing:true});
  fireEvent(dialog,new Event('cancel',{cancelable:true}));
  expect(onClose).not.toHaveBeenCalled();

  // Clicking the backdrop outside the dialog rect closes.
  fireEvent.click(dialog,{clientX:20,clientY:20});
  expect(onClose).toHaveBeenCalledTimes(1);

  // Non-composing cancel closes.
  onClose.mockClear();
  fireEvent(dialog,new Event('cancel',{cancelable:true}));
  expect(onClose).toHaveBeenCalledTimes(1);
});
