/* Reserve Board V2 — presentation-only adapter.
   Uses read-only snapshots of the existing authorised preview/stats responses.
   No backend requests, scoring, ranking, permissions or writes are added here. */
(function(){
  "use strict";
  const HUES=[165,185,205,225,250,278,308,338];
  const state={plan:null,stats:null,statsPending:false,drawer:null,dock:null,sheet:null};
  const $=id=>document.getElementById(id);
  const esc=v=>String(v==null?"":v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const num=v=>(v===null||v===undefined||v===""||!Number.isFinite(Number(v)))?null:Number(v);
  const hue=p=>HUES[Math.max(0,Math.min(7,Number(p)-1))]||HUES[0];

  function buildDashboard(planPanel){
    if($("subxBoardV2"))return;
    const section=document.createElement("section");
    section.id="subxBoardV2";
    section.className="subx-v2-dashboard";
    section.setAttribute("aria-label","لوحة حصص الاحتياط وميزان العدالة");
    section.innerHTML=
      '<section class="subx-v2-board-card">'+
        '<div class="subx-v2-card-heading"><div><span class="subx-v2-eyebrow">لوحة اليوم</span><h3>الحصص المنتظرة والتكليفات</h3><p>قيم الجهد معروضة كما أعادها محرك الاحتياط.</p></div><span class="subx-v2-period-count" id="subxBoardV2PeriodCount">—</span></div>'+
        '<div class="subx-v2-metrics" id="subxBoardV2Metrics"></div>'+
        '<div class="subx-v2-grid-wrap"><div class="subx-v2-board-grid" id="subxBoardV2Grid"></div></div>'+
        '<div class="subx-v2-mobile-lessons" id="subxBoardV2Mobile"></div>'+
        '<p class="subx-v2-board-note" id="subxBoardV2Note" role="status">اختر المعلمين الغائبين لعرض حصصهم من الجدول المعتمد، ثم أنشئ الاقتراح.</p>'+
      '</section>'+
      '<aside class="subx-v2-fairness-card" aria-label="ميزان العدالة">'+
        '<div class="subx-v2-card-heading"><div><span class="subx-v2-eyebrow">مؤشر بصري مستقل</span><h3>ميزان العدالة</h3><p>الرصيد الحالي ثم الجهد الفعلي المقترح فقط.</p></div><span class="subx-v2-scale-icon" aria-hidden="true">⚖</span></div>'+
        '<div id="subxBoardV2Fairness"></div><p class="subx-v2-fairness-foot">المتوسط للقراءة فقط، ولا يدخل في ترتيب المرشحين أو احتساب النقاط.</p>'+
      '</aside>';
    section.classList.add("hidden");
    const smartScreen=$("subxScreen_smart");
    if(smartScreen&&smartScreen.contains(planPanel))smartScreen.insertBefore(section,planPanel);
    else planPanel.insertBefore(section,planPanel.firstElementChild||null);
  }

  function wrapOriginalCandidates(){
    const rows=$("substitutionPlanAssignments"),unassigned=$("substitutionUnassigned");
    if(!rows||!rows.parentNode||$("subxCandidateDetailsV2"))return;
    const details=document.createElement("details");
    details.id="subxCandidateDetailsV2";details.className="subx-v2-candidate-details";
    details.innerHTML='<summary><span><b>تفاصيل المرشحين وتغيير البديل</b><small>القائمة الأصلية بترتيب محرك الخادم، دون إعادة فرز</small></span><span class="subx-v2-details-chevron" aria-hidden="true">⌄</span></summary><div class="subx-v2-candidate-content" id="subxCandidateDetailsV2Content"></div>';
    rows.parentNode.insertBefore(details,rows);
    const content=$("subxCandidateDetailsV2Content");
    content.appendChild(rows);if(unassigned)content.appendChild(unassigned);
  }

  function mountRealRulesDrawer(root,wrapper){
    const drawer=root.querySelector("#subxRulesDrawer");
    if(!drawer)return;
    state.drawer=drawer;
    drawer.setAttribute("role","dialog");
    drawer.setAttribute("aria-modal","true");
    drawer.setAttribute("aria-hidden",drawer.hidden?"true":"false");
    if(drawer.parentElement!==wrapper)wrapper.appendChild(drawer);
    const panel=drawer.querySelector(".subx-points-panel");
    if(panel){
      const heading=panel.querySelector(".subx-points-heading span");
      if(heading)heading.textContent="وزن الحصة وجهد البديل الفعلي";
      const matrix=panel.querySelector(".subx-points-matrix");
      if(matrix){
        matrix.id="subxBoardV2RuleValues";
        matrix.innerHTML='<p class="subx-v2-rule-empty">لا تُعرض أوزان افتراضية ثابتة هنا. تظهر قيمة الجهد التي أعادها الخادم لكل بديل بعد الاقتراح، مع مراعاة حمله التدريسي.</p>';
      }
    }
    const corrections=[
      [".rule-blue p","الرصيد التراكمي عامل ضمن مفاضلة متعددة؛ وليس العامل الوحيد في اختيار البديل."],
      [".rule-violet p","لا تظهر إلا الخيارات التي اجتازت فحوص الأهلية والتفرغ والصلاحيات للحصة المطلوبة."],
      [".rule-cyan p","تؤخذ تكليفات المعلم في اليوم وعدد مرات الاحتياط في الحسبان ضمن سياسة الخادم."],
      [".rule-rose p","يراعي المحرك الحصص المتجاورة والتتابع المرهق وفق السياسة الفعلية."],
      [".rule-amber p","يراعي المحرك رصيد التعويضات وسجل الحالات الطارئة؛ ولا تضيف الواجهة نقاطاً من عندها."]
    ];
    corrections.forEach(([selector,value])=>{const node=drawer.querySelector(selector);if(node)node.textContent=value;});
    drawer.querySelector("#subxRulesClose")?.addEventListener("click",closeRules,true);
    drawer.addEventListener("click",e=>{if(e.target===drawer)closeRules();});
  }

  function openRules(){
    if(!state.drawer)return;
    state.drawer.hidden=false;state.drawer.classList.remove("hidden");state.drawer.setAttribute("aria-hidden","false");
    state.drawer.querySelector("#subxRulesClose")?.focus({preventScroll:true});
  }
  function closeRules(){
    if(!state.drawer)return;
    state.drawer.classList.add("hidden");state.drawer.hidden=true;state.drawer.setAttribute("aria-hidden","true");
    $("subxOpenRulesBtn")?.focus({preventScroll:true});
  }

  function mountMobileDock(wrapper){
    const gen=$("substitutionGenerateButton"),save=$("substitutionSaveButton");
    if(!gen||!save||state.dock)return;
    const genPlaceholder=document.createComment("reserve-v2-generate-home");
    const savePlaceholder=document.createComment("reserve-v2-save-home");
    gen.parentNode.insertBefore(genPlaceholder,gen);
    save.parentNode.insertBefore(savePlaceholder,save);
    const smartScreen=$("subxScreen_smart");
    if(!smartScreen)return;
    const dock=document.createElement("div");
    dock.id="subxBoardV2MobileActions";dock.className="subx-v2-mobile-actions";
    dock.setAttribute("role","group");dock.setAttribute("aria-label","إجراءات توزيع الاحتياط");
    const genSlot=document.createElement("div"),saveSlot=document.createElement("div");
    genSlot.className=saveSlot.className="subx-v2-mobile-action";dock.append(genSlot,saveSlot);
    // Keep the real controls inside the actual smart screen so existing selectors,
    // accessibility relationships and delegated listeners continue to work.
    smartScreen.appendChild(dock);
    state.dock=dock;
    const sync=()=>{
      const smart=$("subxScreen_smart"),mobile=matchMedia("(max-width:700px)").matches;
      const dockActive=mobile&&!!smart&&smart.classList.contains("is-visible");
      dock.classList.toggle("is-active",dockActive);
      wrapper.classList.toggle("has-v2-mobile-dock",dockActive);
      if(dockActive){if(gen.parentNode!==genSlot)genSlot.appendChild(gen);if(save.parentNode!==saveSlot)saveSlot.appendChild(save);}
      else{
        if(genPlaceholder.parentNode&&gen.parentNode!==genPlaceholder.parentNode)genPlaceholder.parentNode.insertBefore(gen,genPlaceholder.nextSibling);
        if(savePlaceholder.parentNode&&save.parentNode!==savePlaceholder.parentNode)savePlaceholder.parentNode.insertBefore(save,savePlaceholder.nextSibling);
      }
    };
    addEventListener("resize",sync,{passive:true});
    const observer=new MutationObserver(sync);
    wrapper.querySelectorAll(".subx-screen").forEach(screen=>observer.observe(screen,{attributes:true,attributeFilter:["class"]}));
    sync();
  }

  function normalise(detail){
    const count=num(detail?.periodCount);
    return {
      periodCount:Number.isInteger(count)&&count>=1&&count<=8?count:0,
      animate:detail?.animate===true,
      isPreview:detail?.preview===true,
      periodPointsByPeriod:Array.isArray(detail?.periodPointsByPeriod)?detail.periodPointsByPeriod:[],
      absentTeacherNames:Array.isArray(detail?.absentTeacherNames)?detail.absentTeacherNames.map(String):[],
      previewLessons:Array.isArray(detail?.previewLessons)?detail.previewLessons:[],
      assignments:Array.isArray(detail?.assignments)?detail.assignments:[],
      existingAssignments:Array.isArray(detail?.existingAssignments)?detail.existingAssignments:[],
      unassigned:Array.isArray(detail?.unassigned)?detail.unassigned:[]
    };
  }

  function snapshotCells(plan){
    const map=new Map();
    plan.assignments.forEach(item=>map.set(String(item.absentTeacherName)+"::"+Number(item.period),{kind:"proposed",item}));
    plan.existingAssignments.forEach(item=>{const key=String(item.absentTeacherName)+"::"+Number(item.period);if(!map.has(key))map.set(key,{kind:"saved",item});});
    plan.unassigned.forEach(item=>{const key=String(item.absentTeacherName)+"::"+Number(item.period);if(!map.has(key))map.set(key,{kind:"pending",item});});
    plan.previewLessons.forEach(item=>{const key=String(item.absentTeacherName)+"::"+Number(item.period);if(!map.has(key))map.set(key,{kind:"not_proposed",item});});
    return map;
  }

  function effort(item){
    return item.effortPoints==null||item.effortPoints===""?"قيمة الجهد غير متاحة":Number(item.effortPoints).toFixed(2)+" نقطة جهد";
  }
  function cellHtml(record,absent,period){
    const item=record.item||{},cls=esc(item.className||"—"),subject=esc(item.subject||"—"),tone=hue(period);
    if(record.kind==="proposed"){
      return '<button type="button" class="subx-v2-lesson is-assigned" style="--tone:'+tone+'" data-subx-v2-open-row="'+esc(item.rowIndex)+'" aria-label="فتح خيارات الحصة '+period+' للمعلم '+esc(absent)+'"><b>'+esc(item.substituteTeacherName||"لم يحدد")+'</b><small>'+cls+' · '+subject+'</small><span class="subx-v2-effort-label">'+esc(effort(item))+'</span><span class="subx-v2-cell-action">تغيير البديل</span></button>';
    }
    if(record.kind==="saved"){
      return '<div class="subx-v2-lesson is-saved" style="--tone:'+tone+'"><b>'+esc(item.substituteTeacherName||"تكليف محفوظ")+'</b><small>'+cls+' · '+subject+'</small><span class="subx-v2-saved-label">محفوظ مسبقاً</span></div>';
    }
    if(record.kind==="not_proposed"){
      return '<div class="subx-v2-lesson is-unassigned is-not-proposed" style="--tone:'+tone+'"><b>لم يُقترح البديل بعد</b><small>'+cls+' · '+subject+'</small><span class="subx-v2-pending-label">بانتظار الاقتراح العادل</span></div>';
    }
    return '<div class="subx-v2-lesson is-unassigned" style="--tone:'+tone+'"><b>بانتظار بديل</b><small>'+cls+' · '+subject+'</small><span class="subx-v2-pending-label">لا يوجد مرشح مستوفٍ للشروط</span></div>';
  }
  function mobileHtml(record,absent,period){
    const item=record.item||{},tone=hue(period),classSubject=esc((item.className||"—")+" · "+(item.subject||"—"));
    const intro='<span class="subx-v2-mobile-period" style="--tone:'+tone+'">'+period+'</span><span class="subx-v2-mobile-info"><b>'+classSubject+'</b>';
    if(record.kind==="proposed")return '<button type="button" class="subx-v2-mobile-lesson is-assigned" data-subx-v2-open-row="'+esc(item.rowIndex)+'" aria-label="فتح خيارات الحصة '+period+' للمعلم '+esc(absent)+'">'+intro+'<small>'+esc(item.substituteTeacherName||"لم يحدد")+' · '+esc(effort(item))+'</small></span><span class="subx-v2-mobile-action">تغيير</span></button>';
    if(record.kind==="saved")return '<div class="subx-v2-mobile-lesson is-saved">'+intro+'<small>'+esc(item.substituteTeacherName||"محفوظ")+' · محفوظ مسبقاً</small></span></div>';
    if(record.kind==="not_proposed")return '<div class="subx-v2-mobile-lesson is-unassigned is-not-proposed">'+intro+'<small>بانتظار الاقتراح العادل</small></span></div>';
    return '<div class="subx-v2-mobile-lesson is-unassigned">'+intro+'<small>بانتظار بديل · لا يوجد مرشح مؤهل</small></span></div>';
  }

  function fairnessData(){
    const rows=[],byName=new Map();
    (Array.isArray(state.stats)?state.stats:[]).forEach(teacher=>{
      const name=String(teacher.teacherName||"").trim(),balance=num(teacher.pointsBalance);
      if(!name||balance===null||byName.has(name))return;
      const row={name,base:balance,parts:[]};rows.push(row);byName.set(name,row);
    });
    if(state.plan)state.plan.assignments.forEach(item=>{
      const name=String(item.substituteTeacherName||"").trim();if(!name)return;
      let row=byName.get(name);
      if(!row){const base=num(item.pointsBalance);if(base===null)return;row={name,base,parts:[]};rows.push(row);byName.set(name,row);}
      const points=num(item.effortPoints);if(points!==null)row.parts.push({period:Number(item.period),points});
    });
    rows.forEach(row=>{row.proposed=row.parts.reduce((a,p)=>a+p.points,0);row.total=row.base+row.proposed;});
    // Display-only ordering to mirror the approved fairness meter.
    rows.sort((a,b)=>a.total-b.total||a.name.localeCompare(b.name,"ar"));
    const totals=rows.map(row=>row.total);
    return {rows,mean:totals.length?totals.reduce((a,b)=>a+b,0)/totals.length:null,spread:totals.length?Math.max(...totals)-Math.min(...totals):null};
  }

  function renderFairness(){
    const host=$("subxBoardV2Fairness");if(!host)return;
    const data=fairnessData();
    if(!data.rows.length){host.innerHTML='<div class="subx-v2-empty-state">'+(state.statsPending?"جارٍ تحميل الأرصدة المتاحة ضمن صلاحيتك...":"لا تتوفر أرصدة معلمين في نطاق الإحصاءات الحالي.")+'</div>';return;}
    const scale=Math.max(1,...data.rows.map(row=>row.total),data.mean||0);
    host.innerHTML=
      '<div class="subx-v2-fairness-legend"><span><i class="subx-v2-legend-base"></i>الرصيد الحالي</span><span><i class="subx-v2-legend-effort"></i>جهد الحصص المقترحة</span><span><i class="subx-v2-legend-mean"></i>المتوسط</span></div>'+
      data.rows.map(row=>{
        const baseWidth=Math.max(0,row.base/scale*100);
        const segments=row.parts.map(part=>'<i class="subx-v2-effort-segment" style="width:'+Math.max(0,part.points/scale*100).toFixed(3)+'%;--tone:'+hue(part.period)+'" title="جهد الحصة '+esc(part.period)+': '+esc(part.points.toFixed(2))+'"></i>').join("");
        const meanAt=data.mean===null?0:Math.max(0,Math.min(100,data.mean/scale*100));
        return '<div class="subx-v2-meter-row"><div class="subx-v2-meter-top"><b>'+esc(row.name)+'</b><span>'+esc(row.base.toFixed(2))+(row.proposed?' <em>+'+esc(row.proposed.toFixed(2))+'</em>':'')+' <strong>'+esc(row.total.toFixed(2))+'</strong></span></div><div class="subx-v2-meter-track" style="--subx-point-unit:'+ (100/scale).toFixed(4)+'%" role="img" aria-label="'+esc(row.name)+': رصيد '+esc(row.base.toFixed(2))+' وجهد مقترح '+esc(row.proposed.toFixed(2))+'"><i class="subx-v2-base-segment" style="width:'+baseWidth.toFixed(3)+'%"></i>'+segments+'<i class="subx-v2-mean-line" style="inset-inline-start:'+meanAt.toFixed(3)+'%"></i></div></div>';
      }).join("")+
      '<div class="subx-v2-mean-caption">متوسط المجموعة الظاهرة: <b>'+esc(data.mean===null?"—":data.mean.toFixed(2))+'</b> نقطة · مؤشر بصري فقط ولا يغير ترتيب المحرك.</div>';
  }

  function renderRuleValues(plan){
    const host=$("subxBoardV2RuleValues");if(!host)return;
    const weights=plan.periodPointsByPeriod.slice().sort((a,b)=>Number(a.period)-Number(b.period));
    const efforts=plan.assignments.slice().sort((a,b)=>Number(a.period)-Number(b.period));
    if(!weights.length&&!efforts.length){host.innerHTML='<p class="subx-v2-rule-empty">لا توجد قيم حصة أو جهد متاحة في استجابة المحرك الحالية.</p>';return;}
    const weightRows=weights.map(item=>'<div class="subx-v2-rule-value"><span>وزن الحصة '+esc(item.period)+' · القيمة المعتمدة</span><b>'+esc(item.points==null?"غير متاحة":Number(item.points).toFixed(2)+" نقطة")+'</b></div>').join("");
    const effortRows=efforts.map(item=>'<div class="subx-v2-rule-value"><span>جهد الحصة '+esc(item.period)+' · '+esc(item.substituteTeacherName||"لم يحدد")+'</span><b>'+esc(item.effortPoints==null?"غير متاح":Number(item.effortPoints).toFixed(2)+" نقطة")+'</b></div>').join("");
    host.innerHTML=(weightRows?'<h4 class="subx-v2-rule-heading">أوزان الحصص كما أعادها المحرك</h4>'+weightRows:'')+
      (effortRows?'<h4 class="subx-v2-rule-heading">الجهد الفعلي بعد مراعاة النصاب</h4>'+effortRows:'');
  }

  function renderMetrics(plan){
    const host=$("subxBoardV2Metrics");if(!host)return;
    const fairness=fairnessData();
    const items=plan.isPreview
      ?[[plan.absentTeacherNames.length,"المعلمون المحددون"],[plan.previewLessons.length,"حصص تنتظر الاقتراح"],[0,"تكليفات مقترحة"],[fairness.spread===null?"—":fairness.spread.toFixed(2),"توازن الأرصدة"]]
      :[[plan.absentTeacherNames.length,"المعلمون الغائبون"],[plan.unassigned.length,"حصص بلا بديل"],[plan.assignments.length,"تكليفات مقترحة"],[fairness.spread===null?"—":fairness.spread.toFixed(2),"فارق المجموعة"]];
    host.innerHTML=items.map(([value,label])=>'<div class="subx-v2-metric"><b>'+esc(value)+'</b><span>'+esc(label)+'</span></div>').join("");
  }

  function renderBoard(){
    const plan=state.plan,board=$("subxBoardV2");if(!plan)return;
    if(!plan.absentTeacherNames.length){board?.classList.add("hidden");return;}
    board?.classList.remove("hidden");
    const grid=$("subxBoardV2Grid"),mobile=$("subxBoardV2Mobile"),note=$("subxBoardV2Note"),count=$("subxBoardV2PeriodCount");
    if(!plan.periodCount){
      if(count)count.textContent="—";if(grid)grid.innerHTML="";if(mobile)mobile.innerHTML="";
      if(note)note.textContent="لم يُرجع إصدار الجدول النشط عدد الحصص في هذه الاستجابة؛ لذلك لا نعرض أعمدة مفترضة.";
      renderMetrics(plan);renderFairness();renderRuleValues(plan);return;
    }
    if(count)count.textContent=plan.periodCount+" حصص في الإصدار النشط";
    const map=snapshotCells(plan);
    const periodPoints=new Map(plan.periodPointsByPeriod.map(item=>[Number(item.period),num(item.points)]).filter(([period,points])=>Number.isInteger(period)&&points!==null));
    const head='<div class="subx-v2-grid-corner">المعلم الغائب</div>'+Array.from({length:plan.periodCount},(_,i)=>{const weight=periodPoints.get(i+1);return '<div class="subx-v2-period-head" style="--tone:'+hue(i+1)+'"><b>'+(i+1)+'</b><span>'+(weight===undefined?'—':esc(weight.toFixed(2))+' نقطة')+'</span></div>';}).join("");
    const rows=plan.absentTeacherNames.map(absent=>{
      let html='<div class="subx-v2-absent-label"><b>'+esc(absent)+'</b><small>حصص اليوم</small></div>';
      for(let period=1;period<=plan.periodCount;period++){
        const record=map.get(absent+"::"+period);
        html+=record?cellHtml(record,absent,period):'<div class="subx-v2-grid-empty" aria-hidden="true"></div>';
      }
      return html;
    }).join("");
    if(grid){grid.innerHTML=head+rows;grid.style.setProperty("--subx-period-count",String(plan.periodCount));grid.style.minWidth=(108+plan.periodCount*92+(plan.periodCount+1)*5)+"px";}
    if(mobile){
      mobile.innerHTML=plan.absentTeacherNames.map(absent=>{
        const lessons=[];
        for(let period=1;period<=plan.periodCount;period++){const record=map.get(absent+"::"+period);if(record)lessons.push(mobileHtml(record,absent,period));}
        return '<section class="subx-v2-mobile-teacher"><h4>'+esc(absent)+'</h4>'+(lessons.length?lessons.join(""):'<p class="subx-v2-no-lessons">لا توجد حصص مسجلة لهذا المعلم في نطاق الاقتراح.</p>')+'</section>';
      }).join("");
    }
    const animationBoard=$("subxBoardV2");
    if(animationBoard){
      animationBoard.classList.remove("subx-v2-plan-arrived");
      if(plan.animate){
        animationBoard.querySelectorAll(".subx-v2-lesson.is-assigned,.subx-v2-mobile-lesson.is-assigned").forEach((el,index)=>el.style.setProperty("--subx-fill-index",String(index)));
        animationBoard.offsetWidth;
        animationBoard.classList.add("subx-v2-plan-arrived");
      }
    }
    if(note)note.textContent=plan.isPreview
      ?"هذه معاينة لحصص المعلمين المحددين من الجدول الأسبوعي المعتمد. الخلايا الصفراء تنتظر الاقتراح؛ لم يُنشأ أي تكليف بعد."
      :plan.unassigned.length?"توجد حصص لم يجد لها المحرك بديلاً مستوفياً للشروط؛ أُبقيت ظاهرة دون اختراع مرشحين.":plan.existingAssignments.length?"التكليفات المحفوظة للتمييز فقط ولا تضاف مرة أخرى إلى الجهد المقترح.":"القيم من استجابة الاقتراح الحالية؛ افتح تفاصيل المرشحين لتغيير البديل بالطريقة الأصلية.";
    renderMetrics(plan);renderFairness();renderRuleValues(plan);
  }

  function refreshCandidateSheet(){
    const sheet=state.sheet,details=$("subxCandidateDetailsV2");
    if(!sheet||!details)return;
    const row=details.querySelector('[data-subx-review-row="'+sheet.rowIndex+'"]');
    if(!row){closeCandidateSheet();return;}
    details.querySelectorAll(".subx-review-absent").forEach(group=>{
      const active=group.contains(row);
      group.classList.toggle("subx-v2-sheet-hidden",!active);
      if(active)group.querySelectorAll("[data-subx-review-row]").forEach(item=>item.classList.toggle("subx-v2-sheet-hidden",item!==row));
    });
    $("substitutionUnassigned")?.classList.add("subx-v2-sheet-hidden");
  }

  function closeCandidateSheet(){
    const details=$("subxCandidateDetailsV2"),trigger=state.sheet?.trigger;
    if(details){
      details.classList.remove("is-sheet-open");
      delete details.dataset.openRow;
      details.open=false;
      details.removeAttribute("aria-modal");
      details.removeAttribute("aria-label");
      details.removeAttribute("role");
      details.querySelectorAll(".subx-v2-sheet-hidden").forEach(item=>item.classList.remove("subx-v2-sheet-hidden"));
    }
    $("substitutionUnassigned")?.classList.remove("subx-v2-sheet-hidden");
    $("subxBoardV2CandidateBackdrop")?.remove();
    const closeButton=$("subxCandidateDetailsV2Content")?.querySelector(".subx-v2-sheet-close");
    if(closeButton)closeButton.hidden=true;
    state.sheet=null;
    if(trigger?.isConnected)trigger.focus({preventScroll:true});
  }

  function openOriginalRow(index,trigger){
    if(index===""||index==null||!Number.isInteger(Number(index)))return;
    const details=$("subxCandidateDetailsV2"),root=$("substitutionView");
    const row=details?.querySelector('[data-subx-review-row="'+Number(index)+'"]');
    if(!details||!row||!root)return;
    closeCandidateSheet();
    const backdrop=document.createElement("button");
    backdrop.type="button";backdrop.id="subxBoardV2CandidateBackdrop";
    backdrop.className="subx-v2-candidate-backdrop";
    backdrop.setAttribute("aria-label","إغلاق خيارات البديل");
    backdrop.addEventListener("click",closeCandidateSheet);
    root.appendChild(backdrop);
    details.open=true;
    details.classList.add("is-sheet-open");
    details.dataset.openRow=String(index);
    details.setAttribute("role","dialog");
    details.setAttribute("aria-modal","true");
    details.setAttribute("aria-label","اختيار بديل للحصة");
    state.sheet={rowIndex:Number(index),trigger:trigger||null};
    const content=$("subxCandidateDetailsV2Content");
    if(content){
      let closeButton=content.querySelector(".subx-v2-sheet-close");
      if(!closeButton){
        closeButton=document.createElement("button");
        closeButton.type="button";closeButton.className="subx-v2-sheet-close";
        closeButton.textContent="إغلاق خيارات البديل";
        closeButton.addEventListener("click",closeCandidateSheet);
        content.insertBefore(closeButton,content.firstChild);
      }
      closeButton.hidden=false;
    }
    refreshCandidateSheet();
    row.scrollIntoView({behavior:"auto",block:"start"});
    row.querySelector("[data-subx-select-candidate]")?.focus({preventScroll:true});
  }

  function init(){
    const root=$("substitutionView"),wrapper=root?.querySelector(".subx-wrapper"),panel=$("substitutionPlanPanel");
    if(!root||!wrapper||!panel||root.dataset.reserveBoardV2Ready==="1")return;
    root.dataset.reserveBoardV2Ready="1";
    buildDashboard(panel);wrapOriginalCandidates();mountRealRulesDrawer(root,wrapper);mountMobileDock(wrapper);
    $("subxOpenRulesBtn")?.addEventListener("click",openRules,true);
    document.addEventListener("keydown",e=>{if(e.key==="Escape"&&state.sheet)closeCandidateSheet();else if(e.key==="Escape"&&state.drawer&&!state.drawer.hidden)closeRules();});
    $("subxBoardV2Grid")?.addEventListener("click",e=>{const button=e.target.closest("[data-subx-v2-open-row]");if(button)openOriginalRow(button.getAttribute("data-subx-v2-open-row"),button);});
    $("subxBoardV2Mobile")?.addEventListener("click",e=>{const button=e.target.closest("[data-subx-v2-open-row]");if(button)openOriginalRow(button.getAttribute("data-subx-v2-open-row"),button);});
    window.dispatchEvent(new CustomEvent("subx:board-v2-ready",{detail:{version:2}}));
  }

  window.addEventListener("subx:absentees-loaded",e=>{state.plan=normalise(e.detail||{});renderBoard();});
  window.addEventListener("subx:plan-rendered",e=>{state.plan=normalise(e.detail||{});if(state.plan.animate)closeCandidateSheet();renderBoard();if(state.sheet)refreshCandidateSheet();});
  window.addEventListener("subx:stats-loading",()=>{state.statsPending=true;renderFairness();});
  window.addEventListener("subx:stats-loaded",e=>{
    state.stats=(Array.isArray(e.detail?.teachers)?e.detail.teachers:[]).map(t=>({teacherName:String(t.teacherName||"").trim(),pointsBalance:num(t.pointsBalance)})).filter(t=>t.teacherName&&t.pointsBalance!==null);
    state.statsPending=false;renderBoard();
  });
  window.addEventListener("subx:stats-error",()=>{state.statsPending=false;renderFairness();});
  if(document.readyState==="complete")init();else document.addEventListener("DOMContentLoaded",init,{once:true});
})();