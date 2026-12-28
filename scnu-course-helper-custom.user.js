// ==UserScript==
// @name         豆豆 · 华师自定义选课助手
// @version      1.0.1
// @description  检查指定教学班余位；可由本人启动正常选课按钮，不处理登录或验证码。
// @match        https://jwxt.scnu.edu.cn/xsxk/zzxkyzb_cxZzxkYzbIndex.html*
// @grant        none
// @run-at       document-idle
// ==/UserScript==
(function () {
  'use strict';
  // 独立精简实现：参考 Auto_courseGrabber 的课程清单、状态面板思路。
  // 无网络 API、密码、Cookie 读取或退选操作；所有查询依赖可见页面。
  let courses = [];
  const storageKey = 'ddCourseHelper.customCourses.v1';
  function parseCourses(input) {
    const courses = [];
    const seen = new Set();
    const lines = input.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const fields = line.split(/[,，]/);
      if (fields.length !== 3) throw Error('第 ' + (i + 1) + ' 行请填写教学班号、课程名、教师，用逗号分隔');
      const code = fields[0].trim().toUpperCase();
      const name = fields[1].trim();
      const teacher = fields[2].trim();
      const match = /^([A-Z0-9]+)-([A-Z0-9]+)$/.exec(code);
      if (!match || !name || !teacher) throw Error('第 ' + (i + 1) + ' 行的教学班号、课程名或教师有误');
      if (seen.has(code)) throw Error('第 ' + (i + 1) + ' 行的教学班已添加');
      seen.add(code);
      courses[courses.length] = {courseId:match[1], code, name, teacher};
    }
    if (!courses.length) throw Error('请先填写至少一个教学班');
    return courses;
  }
  const end = Date.parse('2026-12-28T23:00:00+08:00');
  const norm = s => String(s || '').replace(/\s+/g,'');
  function seat(s) {
    s=norm(s);
    if(s==='已满')return 'full';
    const m=s.match(/^(\d+)\/(\d+)$/);
    if(!m || +m[2]<1)return 'unknown';
    return +m[1]<+m[2]?'open':'full';
  }
  function identify(row, course) {
    if (!row || row.length < 11) return false;
    return norm(row[0]) === '(2026-2027-2)-'+course.code &&
      norm(row[1]).includes(course.teacher) &&
      norm(row[10]) === '选课';
  }
  function intervalSeconds(x){
    const n = Number(x); return Number.isFinite(n) && n > 0 ? Math.min(600, n) : 60;
  }
  if(typeof module!=='undefined' && module.exports){
    module.exports={parseCourses,seat,identify,intervalSeconds,end};return;
  }
  if(location.hostname!=='jwxt.scnu.edu.cn'||document.getElementById('ddCustomCourseHelper'))return;
  const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
  const visible=el=>Boolean(typeof el?.getClientRects==='function' && el.getClientRects().length && getComputedStyle(el).visibility!=='hidden');
  const text=el=>norm(el?.innerText||'');
  let working=false, generation=0, timer=null, lastFinishedAt=null;
  let opened=new Set();
  let selected=new Set();
  const headingRead = new Set();
  const p=document.createElement('div');
  p.id='ddCustomCourseHelper';
  Object.assign(p.style,{position:'fixed',top:'14px',left:'18px',width:'310px',maxHeight:'70vh',overflow:'auto',zIndex:'99999',background:'#fff',color:'#203848',border:'1px solid #9ab9cc',borderRadius:'12px',boxShadow:'0 6px 22px #0002',padding:'14px',font:'14px/1.5 system-ui'});
  p.innerHTML='<div style="font-size:17px;font-weight:bold">🐧 豆豆 · 华师自定义选课助手</div><div style="font-size:12px;margin:7px 0">每行填一个教学班，按填写顺序检查</div><label for="ddCourseInput">教学班号、课程名、教师，用逗号分隔</label><textarea id="ddCourseInput" rows="4" spellcheck="false" placeholder="例如 12C04940-01，海商法，徐锦堂" style="box-sizing:border-box;width:100%;margin:5px 0 5px"></textarea><div style="margin-bottom:10px"><button id="ddAddLine" type="button">添加下一行</button></div><label>检查间隔（秒） <input id="ddInterval" type="number" step="any" max="600" value="60" style="width:70px"></label><div style="margin:8px 0"><label><input id="ddAuto" type="checkbox"> 本人启用有位点选课（如页面需确认则停）</label></div><div style="display:flex;gap:8px;margin:10px 0"><button id="ddStart" type="button">开始查看</button><button id="ddStop" type="button">停止</button></div><div id="ddStatus" aria-live="polite">填写教学班后点「开始查看」。</div><div id="ddList"></div><div id="ddLog" style="font-size:12px;white-space:pre-wrap;max-height:140px;overflow:auto"></div>';
  document.body.append(p);
  const $=id=>p.querySelector('#'+id);
  try { $('ddCourseInput').value = localStorage.getItem(storageKey) || ''; } catch {}
  try { courses = parseCourses($('ddCourseInput').value); } catch {}
  const courseInput = $('ddCourseInput');
  courseInput.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    courseInput.setRangeText('\n', courseInput.selectionStart, courseInput.selectionEnd, 'end');
  });
  courseInput.addEventListener('keyup', event => {
    if (event.key === 'Enter' && !event.isComposing) event.stopPropagation();
  });
  $('ddAddLine').onclick = () => {
    const end = courseInput.value.length;
    if (end && !courseInput.value.endsWith('\n')) courseInput.setRangeText('\n', end, end, 'end');
    courseInput.focus();
    courseInput.setSelectionRange(courseInput.value.length, courseInput.value.length);
  };
  const statuses=new Map();
  const auto=()=>Boolean($('ddAuto')?.checked);
  function redraw(){
    const list=$('ddList'); list.replaceChildren();
    for(const c of courses){const line=document.createElement('div');line.style.margin='5px 0';
      line.textContent=c.name+' ｜ '+(statuses.get(c.code)||'待查');list.append(line);}
  }
  function log(v){
    const line=document.createElement('div');line.textContent=new Date().toLocaleTimeString('zh-CN')+' '+v;
    $('ddLog').prepend(line);while($('ddLog').children.length>20)$('ddLog').lastChild.remove();
  }
  function stop(msg){$('ddCourseInput').disabled=false;$('ddAddLine').disabled=false;working=false;generation++;clearTimeout(timer);timer=null;lastFinishedAt=null;$('ddStatus').textContent=msg; log(msg);}
  function guard(){
    if(Date.now()>=end)throw Error('本轮选课已截止');
    if(!norm(document.body.innerText).includes('自主选课'))throw Error('登录可能已过期，需自行重新登录');
    let warnings = '';
    for (const el of document.querySelectorAll('.modal.in,.modal.show,[role="alert"],.bootbox')) {
      if (visible(el)) warnings += ' ' + text(el);
    }
    if(/频繁|黑名单|登录超时|重新登录|验证码|人机验证|访问受限|操作失败/.test(warnings))throw Error('页面提示登录或操作限制，已停止');
  }
  function findHeading(c) {
    const heading = '(' + c.courseId + ')' + c.name;
    for (const h of document.querySelectorAll('#contentBox .panel-heading.kc_head')) {
      if (visible(h) && text(h).includes(heading)) return h;
    }
    return null;
  }
  function visibleCells(row) {
    const cells = [];
    for (const cell of row.cells ?? row.children) {
      if (visible(cell)) cells[cells.length] = cell;
    }
    return cells;
  }
  function findRow(c) {
    const expected = '(2026-2027-2)-' + c.code;
    for (const field of document.querySelectorAll('.jxbmc')) {
      if (visible(field) && text(field) === expected) {
        const row = field.closest('tr,[role="row"]');
        if (row) return row;
      }
    }
    for (const row of document.querySelectorAll('#contentBox tr,#contentBox [role="row"]')) {
      const cells = visibleCells(row);
      if (cells.length === 11 && text(cells[0]) === expected) return row;
    }
    return null;
  }
  function readClass(row, course) {
    const cells = visibleCells(row);
    const named = [...row.querySelectorAll('.jxbmc,.jsxmzc,.rsxx')];
    const field = (className, index) => {
      for (const node of named) {
        if (node.classList.contains(className) && visible(node)) return node;
      }
      return cells.length === 11 ? cells[index] : null;
    };
    const className = text(field('jxbmc', 0));
    const teacher = text(field('jsxmzc', 1));
    const capacityField = field('rsxx', 9);
    const capacity = text(capacityField).replace(/^[〖【\[]|[〗】\]]$/g, '');
    if (className !== '(2026-2027-2)-' + course.code || !teacher.includes(course.teacher)) return null;
    return {capacity, result: capacity === '已满' || visible(capacityField?.querySelector('.full')) ? 'full' : seat(capacity)};
  }
  async function waitRow(c, gen) {
    for (let i = 0; i < 32 && working && gen === generation; i++) {
      const row = findRow(c);
      if (row) return row;
      await sleep(250);
    }
    return null;
  }
  function listSize() {
    let count = 0;
    for (const h of document.querySelectorAll('#contentBox .panel-heading.kc_head')) {
      if (visible(h)) count++;
    }
    return count;
  }
  function pageControl(labels) {
    let match = null;
    for (const control of document.querySelectorAll('button,a,[role="button"],input[type="button"],input[type="submit"]')) {
      if (!visible(control) || control.disabled || control.getAttribute('aria-disabled') === 'true') continue;
      if (!labels.has(text(control) || norm(control.value))) continue;
      if (match) return null;
      match = control;
    }
    return match;
  }
  async function waitForListGrowth(previous, gen) {
    for (let i = 0; i < 20 && working && gen === generation; i++) {
      guard();
      if (listSize() > previous) {
        await sleep(750);
        return working && gen === generation;
      }
      await sleep(300);
    }
    return false;
  }
  async function loadCourses(gen) {
    if (listSize() === 0) {
      const query = pageControl(new Set(['查询','搜索']));
      if (!query) throw Error('课程列表为空，未找到唯一的查询按钮');
      $('ddStatus').textContent = '正在查询课程…';
      query.click();
      if (!await waitForListGrowth(0, gen)) return;
    }
    for (let page = 0; page < 8 && working && gen === generation; page++) {
      let found = 0;
      for (const course of courses) {
        if (findHeading(course)) found++;
      }
      if (found === courses.length) return;
      const more = pageControl(new Set(['点此查看更多','查看更多','加载更多']));
      if (!more) return;
      guard();
      const previous = listSize();
      $('ddStatus').textContent = '正在加载更多课程，已找到 ' + found + ' / ' + courses.length + ' 门…';
      more.click();
      if (!await waitForListGrowth(previous, gen)) return;
    }
  }
  async function checkCycle(gen){
    guard();await loadCourses(gen);let newSeats=[];
    for(const c of courses){
      if(!working||gen!==generation)return;
      guard();
      const h=findHeading(c);
      if(!h){statuses.set(c.code,'查询后仍未找到课程');continue;}
      if(text(h).includes('状态：已选')){statuses.set(c.code,'已选');selected.add(c.code);opened.delete(c.code);continue;}
      selected.delete(c.code);
      let r = findRow(c);
      if (r && headingRead.has(c.code)) {
        h.click();
        await sleep(350);
        if (!working || gen !== generation) return;
        r = findRow(c);
      }
      if (!r) {
        if (h.getAttribute('aria-expanded') !== 'true') h.click();
        r = await waitRow(c, gen);
      }
      if (!working || gen !== generation) return;
      if (!r) {
        statuses.set(c.code, '班级明细未读到，请展开核对');
        continue;
      }
      headingRead.add(c.code);
      const info = readClass(r, c);
      if (!info) {
        statuses.set(c.code, '班号或教师需核对');
        continue;
      }
      const {capacity, result} = info;
      if(result==='open'){
        statuses.set(c.code,'有余位 '+capacity);
        if(auto()){
          guard();
          let gradeHeader = null;
          for (const header of document.querySelectorAll('h5')) {
            if (visible(header) && text(header).includes('本学期已选学分')) {
              gradeHeader = header;
              break;
            }
          }
          const creditMatch=text(gradeHeader).match(/本学期已选学分(\d+(?:\.\d+)?)/);
          const courseCredits = text(h).match(/(\d+(?:\.\d+)?)学分/);
          if(!creditMatch||!courseCredits||+creditMatch[1]+Number(courseCredits[1])>40){stop('学分未核实或将超上限，需本人确认');return;}
          const buttons = [];
          for (const button of r.querySelectorAll('button')) {
            if (visible(button) && !button.disabled && text(button) === '选课') buttons[buttons.length] = button;
          }
          if(buttons.length!==1){stop('选课按钮无法唯一确认，请本人操作');return;}
          if(!working||gen!==generation)return;
          buttons[0].click();
          await sleep(1200);
          // 任何弹窗由本人处理，不自动确认未知弹窗。
          let hasDialog = false;
          for (const dialog of document.querySelectorAll('.modal.in,.modal.show,[role="dialog"],.bootbox')) {
            if (visible(dialog)) {
              hasDialog = true;
              break;
            }
          }
          if(hasDialog){stop(c.name+'：请查看学校提示并自行确认');return;}
          guard();
          const updated=findHeading(c);
          if(!updated||!text(updated).includes('状态：已选')){stop(c.name+' 提交后未确认成功，请检查页面');return;}
          statuses.set(c.code,'已选');selected.add(c.code);log(c.name+' 已选');redraw();
        } else if(!opened.has(c.code)){opened.add(c.code);newSeats.push(c);}
      }else{statuses.set(c.code,result==='full'?'已满':'容量未知');opened.delete(c.code);}
      redraw();
      await sleep(750);
    }
    redraw();
    if(newSeats.length){
      const first=newSeats[0];const h=findHeading(first);if(h&&!findRow(first)){h.click();await waitRow(first,gen);}
      const r=findRow(first);if(r)r.scrollIntoView({block:'center',behavior:'smooth'});
      let courseNames = '';
      for (const course of newSeats) courseNames += (courseNames ? '、' : '') + course.name;
      const msg = courseNames + ' 有余位，请点击学校页面的选课按钮。';
      stop(msg);
      try { if('Notification' in window && Notification.permission==='granted') new Notification('豆豆：课程有余位',{body:msg}); }catch{}
      return;
    }
    if(selected.size===courses.length){stop('目标教学班均已选，结束');return;}
    log('本轮查看结束');
  }
  function scheduleNext(gen) {
    clearTimeout(timer);
    const seconds = intervalSeconds($('ddInterval').value);
    const due = lastFinishedAt + seconds * 1000;
    const formatTime = time => new Date(time).toLocaleTimeString('zh-CN');
    $('ddStatus').textContent = '最近检查 ' + formatTime(lastFinishedAt) +
      ' ｜ 下次检查 ' + formatTime(Math.max(Date.now(), due)) + '（间隔 ' + seconds + ' 秒）';
    timer = setTimeout(() => {
      timer = null;
      lastFinishedAt = null;
      if (!working || gen !== generation) return;
      $('ddStatus').textContent = '检查中…';
      cycle(gen);
    }, Math.max(0, due - Date.now()));
  }
  $('ddInterval').onchange = () => {
    $('ddInterval').value = intervalSeconds($('ddInterval').value);
    if (working && timer !== null) scheduleNext(generation);
  };
  async function cycle(gen){
    try {
      await checkCycle(gen);
    } catch (err) {
      if (working && gen === generation) {
        console.error('[豆豆] 检查失败', err);
        stop(err?.message || '异常，已停止');
      }
    }
    if (working && gen === generation) {
      lastFinishedAt = Date.now();
      scheduleNext(gen);
    }
  }
  $('ddStart').onclick=()=>{
    if(working)return;
    if('Notification' in window&&Notification.permission==='default')Notification.requestPermission().catch(()=>{});
    if(Date.now()>=end){stop('本轮已截止');return;}
    try {
      courses = parseCourses($('ddCourseInput').value);
    } catch (err) {
      stop(err.message);
      return;
    }
    try { localStorage.setItem(storageKey, $('ddCourseInput').value); } catch {}
    statuses.clear();
    selected.clear();
    $('ddCourseInput').disabled = true; $('ddAddLine').disabled = true;
    redraw();
    working=true;opened.clear();headingRead.clear();generation++;$('ddStatus').textContent='检查中…';cycle(generation);
  };
  $('ddStop').onclick=()=>stop('已手动停止');
  redraw();
})();
