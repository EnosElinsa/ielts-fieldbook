import { answerLimit, questionKeyAudit } from '../../src/domain/exam/answerRules.ts';
import { reviewedQuestion } from '../../src/domain/exam/questionRevisions.ts';
import { parseFragment } from 'parse5';
import { createHash } from 'node:crypto';
export const hash = value => createHash('sha256').update(typeof value === 'string' || ArrayBuffer.isView(value) ? value : JSON.stringify(value)).digest('hex');
const allowed = new Set(['p','div','section','span','strong','b','em','i','u','br','table','thead','tbody','tr','td','th','ul','ol','li','h1','h2','h3','h4','sup','sub','img']);
const escape = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const fragment = value => parseFragment(String(value || '').replaceAll('\\"','"'));
const sourceImageUrl = /^https:\/\/(?:(?:resource|uimg|img1|static)\.gximg\.cn\/|tz-oss1\.oss-cn-qingdao\.aliyuncs\.com\/exam\/)/;
export function htmlText(value) {
  function read(node) {
    if(node.nodeName==='#text')return node.value;
    if(['script','style'].includes(node.tagName))return '';
    return (node.childNodes||[]).map(read).join('')+(['p','div','tr','li','br','section'].includes(node.tagName)?'\n':'');
  }
  return read(fragment(value)).replace(/\u00a0/g,' ').replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').replace(/\n+/g,'\n').trim();
}
export function safeHtml(value) {
  function render(node) {
    if(node.nodeName==='#text')return escape(node.value).replace(/#####-(\d+)-#####/g,'<strong>[$1 ____]</strong>').replace(/\^+_[\s\S]*?_\^+/g,'');
    if(['script','style','iframe','object','embed','form'].includes(node.tagName))return '';
    if (node.tagName === 'img' && ['width', 'height'].every(name => node.attrs?.some(attr => attr.name === name && attr.value === '0'))) return '<span></span>';
    const inner=(node.childNodes||[]).map(render).join('');
    if(!allowed.has(node.tagName))return inner;
    const attrs=(node.attrs||[]).filter(a=>['colspan','rowspan','alt'].includes(a.name)||node.tagName==='img'&&a.name==='src'&&sourceImageUrl.test(a.value)).map(a=>` ${a.name}="${escape(a.value)}"`).join('');
    return `<${node.tagName}${attrs}>${inner}${['br','img'].includes(node.tagName)?'':`</${node.tagName}>`}`;
  }
  return render(fragment(value));
}
export function sourceType(section, instructions) {
  const names=(section.options||[]).map(o=>htmlText(o.title).toUpperCase());
  if(names.includes('TRUE')&&names.includes('FALSE'))return 'true-false';
  if(names.includes('YES')&&names.includes('NO'))return 'yes-no';
  if(/headings?/i.test(instructions))return 'heading';
  const type=String(section.type);
  if(type==='2')return 'multiple';
  if(/flow.?chart/i.test(instructions))return 'flow';
  if(/label the (?:map|plan|diagram)/i.test(instructions))return 'map';
  if(/summary/i.test(instructions))return 'summary';
  if(type==='1')return 'single';
  if(['7','10','15','16','17'].includes(type))return 'gap';
  if(['4','5','9','11','12','13','14','18','19','20','21','22','24','26','28','29'].includes(type))return 'matching';
  throw new Error(`Unknown source question type ${type}`);
}
const sentenceText = text => htmlText(text).replace(/^(?:[A-Z][A-Z\s]{0,30}):\s*/, '').replace(/\s*Q\s*(?:\d+(?:\s*[-–—,，]\s*\d+)*)?\s*解析/g, '').trim();
const answerSlotCount = question => question.type==='multiple'&&Number.isInteger(question.points)&&question.points>0?question.points:1;
export function declaredQuestionNumbers(...texts) {
  const numbers=new Set();
  for(const text of texts)for(const match of htmlText(text).matchAll(/\b(?:questions?|boxes?)\s*(\d{1,3})(?:\s*(?:[-–—−]|to)\s*(\d{1,3}))?\b/gi)) {
    const first=Number(match[1]),last=Number(match[2]||match[1]);
    if(first<1||last>40||last<first)continue;
    for(let number=first;number<=last;number++)numbers.add(number);
  }
  return [...numbers].sort((a,b)=>a-b);
}
export function normalizeSourceSection(raw) {
  const {job}=raw,detail=raw.detail?.[0]||raw.detail?.['0'];
  if(!detail?.pages?.length)throw new Error(`Section ${job.id} has no question pages`);
  const report=raw.report?.data||{};
  const skill=job.classify===1?'listening':'reading', sectionId=`source:${job.id}`,paperId=`cambridge:${job.book}:${job.test}`;
  const provenance={sourceUrl:job.url,sourceVersion:'ieltscb-2026-10',fetchedAt:raw.fetchedAt||new Date().toISOString(),contentHash:hash({detail,report}),authorization:'User confirmed authorized/internal use'};
  const paper={id:paperId,book:job.book,test:job.test,title:`Cambridge IELTS ${job.book} · Test ${job.test}`,provenance};
  const analysis=report.analysis?.list||[];
  const answers=report.answer?.list||[];
  const questions=[], assets=[];
  const audioUrl=detail.audio||report.audio;
  const audioId=`audio:${job.id}`;
  if(audioUrl)assets.push({id:audioId,sectionId,paperId,kind:'audio',storagePath:`audio/${hash(audioUrl).slice(0,24)}.mp3`,sourceUrl:audioUrl,provenance});
  const sentences=(report.content?.list||[]).filter(s=>s.content&&sentenceText(s.content)&&!/^<.*>$/.test(s.content.trim())).map(s=>({id:`source:${s.id}`,text:sentenceText(s.content),start:Number(s.begin_time)/1000,end:Number(s.end_time)/1000,alignment:'source',questionIds:[]}));
  for(const [pageIndex,page] of detail.pages.entries()) {
    const instructions=htmlText(page.desc), stimulusHtml=safeHtml(page.desc||'')+safeHtml(page.content||''),groupId=`source:${job.id}:page:${pageIndex}`;
    for(const section of page.sections||[]) {
      const type=sourceType(section,instructions);
      const chooseFromList=/correct letter|from (?:the )?(?:box|list)\b|using the list|list of (?:words|phrases)/i.test(instructions);
      const isText=['gap','map','flow','summary'].includes(type)&&!chooseFromList&&(/(?:WORD|NUMBER)/i.test(instructions)||['7','10','15','16','17'].includes(String(section.type)));
      const opts=(section.options||[]).map(o=>({id:String(o.id),text:htmlText(o.title)}));
      const choiceRange=[...(instructions+' '+htmlText(page.content)).matchAll(/\b([A-Z])\s*[-–—]\s*([A-Z])\b/g)].filter(m=>m[2]>=m[1]).sort((a,b)=>(b[2].charCodeAt(0)-b[1].charCodeAt(0))-(a[2].charCodeAt(0)-a[1].charCodeAt(0)))[0];
      const options=!isText&&opts.length&&opts.every(o=>/^[A-Z]$/.test(o.text))&&choiceRange
        ? Array.from({length:choiceRange[2].charCodeAt(0)-choiceRange[1].charCodeAt(0)+1},(_,i)=>String.fromCharCode(choiceRange[1].charCodeAt(0)+i)) : opts.map(o=>o.text);
      const qs=type==='multiple'?section.questions.slice(0,1):section.questions;
      for(const q of qs) {
        const number=Number(q.sort)||Number(String(q.title).match(/^\d+/)?.[0]);
        if(!number)throw new Error(`Missing source question number ${q.id}`);
        const answerIds=[...new Set((type==='multiple'?section.questions:[q]).flatMap(row=>String(row.option_ids||'').split('|').filter(Boolean)))];
        const answerValues=String(q.option_names||'').split('|').map(htmlText).filter(Boolean);
        const answer=isText?answerValues[0]:answerIds.map(id=>opts.find(o=>o.id===id)?.text).filter(Boolean);
        const a=answers.find(a=>String(a.question_id)===String(q.id))?.analysis||analysis.find(a=>Number(a.sort)===number)||{};
        const wordLimit=answerLimit({ instructions }).maxWords;
        let prompt=htmlText(q.title);
        if(!prompt||/^\d+[.\s]*$/.test(prompt))prompt=`Question ${number} · Complete the marked gap in the ${type==='map'?'map':'text above'}.`;
        const evidenceText=htmlText(a.answer_en||a.en||'');
        const found=sentences.find(s=>s.id===`source:${a.origin_id}`)||sentences.find(s=>evidenceText&&s.text.includes(sentenceText(evidenceText)));
        const item={id:`question:${q.id}`,paperId,sectionId,skill,number,type,prompt,instructions,stimulusHtml,groupTitle:page.title,groupId,answer:type==='multiple'?answer:typeof answer==='string'?answer:answer[0]||answerValues[0]||'',options:isText?undefined:options,alternatives:isText?answerValues.slice(1):undefined,maxWords:isText?wordLimit:undefined,points:type==='multiple'?section.questions.length:1,explanation:[evidenceText,a.related?`Paraphrase: ${htmlText(a.related)}`:''].filter(Boolean).join('\n'),evidence:evidenceText||found?{text:evidenceText||found.text,sentenceId:found?.id,start:found?.start,end:found?.end}:undefined,provenance};
        if(found)found.questionIds.push(item.id);
        if(htmlText(a.stem).length>1)item.sourceExplanation=htmlText(a.stem);
        questions.push(reviewedQuestion(item));
      }
    }
  }
  const passages=[];
  if(skill==='reading') {
    const content=htmlText(detail.content), lines=content.split('\n').filter(Boolean);
    const title=htmlText(report.content_title)||lines[0]||`${paper.title} · Passage ${job.part}`;
    const body=lines[0]===title?lines.slice(1):lines;
    const paragraphs=[];
    const marker=/^([A-Z])(?:\s+\d{1,3})?$/;
    const markers=body.filter(line=>marker.test(line));
    const lettered=markers.length>0&&markers.every((line,index)=>line.match(marker)[1]===String.fromCharCode(65+index));
    for(const line of body) {
      const label=lettered&&line.match(marker);
      if(label) paragraphs.push({id:label[1],text:''});
      else if(lettered&&paragraphs.length) paragraphs.at(-1).text += `${paragraphs.at(-1).text?' ':''}${line}`;
      else paragraphs.push({id:`paragraph:${job.id}:${paragraphs.length}`,text:line});
    }
    passages.push({id:`passage:${job.id}`,sectionId,title,paragraphs,provenance});
  }
  const actualCount=questions.reduce((n,q)=>n+answerSlotCount(q),0);
  const declaredCount=declaredQuestionNumbers(...detail.pages.flatMap(page=>[page.title,page.desc])).length;
  const questionCount=Math.max(actualCount,declaredCount);
  const section={id:sectionId,paperId,skill,part:job.part,title:`${skill==='reading'?'Passage':'Part'} ${job.part}`,questionTypes:[...new Set(questions.map(q=>q.type))],questionCount,assetId:audioUrl?audioId:undefined,sentences,status:questions.length&&actualCount===questionCount&&questions.every(q=>Array.isArray(q.answer)?q.answer.length:q.answer)?'ready':'incomplete',provenance};
  return {schemaVersion:1,papers:[paper],sections:[section],passages,questions,assets};
}
export function validateCatalog(catalog) {
  const errors=[],warnings=[];
  const sectionIds=new Set((catalog.sections||[]).map(s=>s.id)),questionIds=new Set();
  const assets=new Map((catalog.assets||[]).map(asset=>[asset.id,asset]));
  if(catalog.schemaVersion!==1)errors.push('Unsupported catalog version');
  for(const key of ['papers','sections','questions','passages','assets'])if(!Array.isArray(catalog[key]))errors.push(`${key} must be an array`);
  for(const q of catalog.questions||[]) {
    if(questionIds.has(q.id))errors.push(`Duplicate question ${q.id}`);questionIds.add(q.id);
    if(!sectionIds.has(q.sectionId))errors.push(`Missing section for ${q.id}`);
    if(!q.answer||(Array.isArray(q.answer)&&!q.answer.length))errors.push(`Missing answer ${q.id}`);
    const images = stimulusImages(q.stimulusHtml);
    if (q.assetId) images.push(`exam-asset:${q.assetId}`);
    if (images.includes(null) || (q.type === 'map' && !images.length)) errors.push(`Missing source image ${q.id}`);
    for (const source of new Set(images.filter(Boolean))) {
      const asset = source.startsWith('exam-asset:') && assets.get(source.slice('exam-asset:'.length));
      if (!asset || asset.kind !== 'image' || !asset.storagePath || asset.unavailable) errors.push(`Invalid source image reference ${q.id}`);
    }
    if(q.options?.length&&!(Array.isArray(q.answer)?q.answer:[q.answer]).every(a=>q.options.includes(a)))errors.push(`Answer outside options ${q.id}`);
    const audit=questionKeyAudit(q);
    if(audit.multiple && audit.allRejected)warnings.push(`Invalid multiple answer set ${q.id}`);
    if(!audit.multiple && audit.allRejected)warnings.push(`Answer conflicts with word limit ${q.id}`);
    if(!audit.multiple && audit.primaryRejected && !audit.allRejected)warnings.push(`Rejected primary answer ${q.id}`);
    if(audit.alternativeRejected)warnings.push(`Rejected alternative ${q.id}`);
    if(audit.ambiguous)warnings.push(`Unclear answer limit ${q.id}`);
  }
  for(const s of catalog.sections||[]) {
    const questions=(catalog.questions||[]).filter(q=>q.sectionId===s.id);
    const actualCount=questions.reduce((count,q)=>count+answerSlotCount(q),0);
    if(Number.isInteger(s.questionCount)&&s.questionCount!==actualCount)errors.push(`Question-count mismatch ${s.id}: expected ${s.questionCount}, received ${actualCount}`);
    const numbers=new Set();
    for(const q of questions) {
      if(!Number.isInteger(q.number)||q.number<1||q.number+answerSlotCount(q)-1>40) { warnings.push(`Invalid question number ${q.id}: ${q.number}`);continue; }
      for(let number=q.number;number<q.number+answerSlotCount(q);number++) {
        if(numbers.has(number))warnings.push(`Duplicate question number ${s.id}: ${number}`);
        numbers.add(number);
      }
    }
    const missing=declaredQuestionNumbers(...questions.flatMap(q=>[q.groupTitle,q.instructions])).filter(number=>!numbers.has(number));
    if(missing.length)warnings.push(`Missing declared question numbers ${s.id}: ${missing.join(', ')}`);
    const audio=(catalog.assets||[]).find(a=>a.id===s.assetId);
    if(s.skill==='reading'&&!(catalog.passages||[]).some(p=>p.sectionId===s.id&&p.paragraphs?.some(p=>p.text?.trim())))errors.push(`Missing reading passage ${s.id}`);
    if(s.skill==='listening'&&!s.assetId)warnings.push(`Missing audio ${s.id}`);
    if(s.skill==='listening'&&!s.sentences?.length)warnings.push(`Missing transcript ${s.id}`);
    for(const sentence of s.sentences||[])if(!Number.isFinite(sentence.start)||!Number.isFinite(sentence.end)||sentence.start<0||sentence.end<=sentence.start||audio?.duration&&sentence.end>audio.duration+.25)warnings.push(`Missing/invalid timestamps ${s.id}/${sentence.id}`);
  }
  return {errors,warnings};
}

function stimulusImages(html) {
  const sources = [];
  function visit(node) {
    if (node.tagName === 'img') sources.push(node.attrs.find(attr => attr.name === 'src')?.value.trim() || null);
    for (const child of node.childNodes || []) visit(child);
  }
  if (/<img\b/i.test(html || '')) visit(fragment(html));
  return sources;
}
