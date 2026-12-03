'use strict';
// Hero-only Ultimate system. Data follows the editable Monster Heroes Design Studio.
// Design Studio entries remain drafts; numerical timings below are playtest tuning.
(function(){
  const specifications=Object.freeze({
    hero:{name:'Infinity Slash',type:'Normal',power:50,targets:'allEnemies',description:'Ten rapid 50-power slashes against every enemy.'},
    jester:{name:'Laugh Attack',type:'Silly',power:0,targets:'self',description:'Psychedelic laughter boosts allied offense and Speed, sacrifices allied defenses, and weakens enemies.'},
    beastTamer:{name:'Berserker Claw',type:'Beast',power:100,targets:'enemy',description:'A heavy claw strike that consumes all Rage to amplify damage.'}
  });
  const chargePerHit=10, maxCharge=100, maxRage=10;
  const classId=()=>game.heroClass||'jester';
  const spec=()=>specifications[classId()]||null;
  const isUltimate=name=>Object.values(specifications).some(entry=>entry.name===name);
  const activeFor=unit=>unit&&Battle.state&&unit===Battle.state.hero&&!unit.enemy;
  const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
  const effectActive=(unit,flag)=>Number.isFinite(unit?.[flag])&&unit[flag]>=Battle.state?.round;
  const data=window.HeroUltimateData=specifications;
  window.HeroUltimates={data,chargePerHit,maxCharge,maxRage,spec};

  // Beast Tamer's new innate supersedes the former blanket Beast damage boost.
  Abilities.RagingInstinct={
    name:'Raging Instinct',
    description:'Each damaging hit taken builds 1 Rage (maximum 10), increasing Attack by 5% per stack. Berserker Claw consumes all Rage.'
  };
  if(HeroClasses.beastTamer){
    HeroClasses.beastTamer.ability='RagingInstinct';
    HeroClasses.beastTamer.data.ability='RagingInstinct';
    HeroClasses.beastTamer.description='A fierce fighter whose Rage builds when damaged. Starts with Frostbite.';
  }

  for(const entry of Object.values(specifications)){
    combatMoves[entry.name]={
      type:entry.type,category:entry.power?'physical':'status',
      power:entry.power,mp:0,target:entry.targets,heroUltimate:true
    };
    moveDescriptions[entry.name]=entry.description;
  }

  function ensureState(){
    const hero=Battle.state?.hero;
    if(!hero)return null;
    if(!Number.isFinite(hero.ultimateCharge))hero.ultimateCharge=0;
    if(!Number.isFinite(hero.rage))hero.rage=0;
    return hero;
  }

  // Resolve secondary effects from their own handler: they are not standard moves.
  // Infinity Slash preserves ten individual hit calculations, without ten charge procs.
  function useUltimate(actor,name,selected){
    const s=Battle.state,entry=specifications[classId()];
    if(!s||!entry||actor!==s.hero||entry.name!==name||actor.ultimateCharge<maxCharge)return;
    actor.ultimateCharge=0;
    const move=combatMoves[name];
    if(name==='Infinity Slash'){
      const targets=Battle.targets(actor,move,selected);
      for(const target of targets){
        let total=0,hits=0;
        for(let i=0;i<10&&target.hp>0;i++){
          const damage=Battle.damage(actor,target,move);
          const lost=Math.min(target.hp,damage);
          target.hp-=lost;total+=lost;hits++;
          target.guard=false;
        }
        Battle.showDamage(target,total,entry.type,hits+' hits');
        if(!target.hp)Battle.creditKO(actor);
        Battle.log(actor.name+' uses Infinity Slash on '+target.name+'! '+hits+' hits · '+total+' damage.');
      }
    }else if(name==='Laugh Attack'){
      // Provisional timing: active this round and the next three rounds.
      for(const ally of Battle.allies())if(ally.hp>0)ally.ultimateLaughBuffUntil=s.round+3;
      for(const foe of Battle.enemies())if(foe.hp>0)foe.ultimateLaughDebuffUntil=s.round+3;
      Battle.log(actor.name+' uses Laugh Attack! Allies gain offense and Speed, lose defense; enemies are weakened for three rounds.');
    }else if(name==='Berserker Claw'){
      const targets=Battle.targets(actor,move,selected);
      const rage=clamp(actor.rage||0,0,maxRage);
      for(const target of targets){
        const damage=Math.max(1,Math.round(Battle.damage(actor,target,move)*(1+rage*.12)));
        const lost=Math.min(target.hp,damage);
        target.hp-=lost;target.guard=false;
        Battle.showDamage(target,lost,entry.type);
        if(!target.hp)Battle.creditKO(actor);
        Battle.log(actor.name+' uses Berserker Claw on '+target.name+'! '+lost+' damage using '+rage+' Rage.');
      }
      actor.rage=0;
    }
    Battle.render();
  }

  // Apply temporary laugh modifiers and permanent (this battle) Rage attack stacks.
  const formerDamage=Battle.damage;
  Battle.damage=(actor,target,move)=>{
    const offense=effectActive(actor,'ultimateLaughBuffUntil')?1.25:effectActive(actor,'ultimateLaughDebuffUntil')?.8:1;
    const defense=effectActive(target,'ultimateLaughBuffUntil')?.8:1;
    const rageBoost=activeFor(actor)&&classId()==='beastTamer'?1+.05*clamp(actor.rage||0,0,maxRage):1;
    const modifiedActor={...actor,attack:actor.attack*offense*rageBoost,specialAttack:actor.specialAttack*offense};
    const modifiedTarget={...target,defense:target.defense*defense,specialDefense:target.specialDefense*defense};
    return formerDamage(modifiedActor,modifiedTarget,move);
  };
  const formerSpeed=Battle.speed;
  Battle.speed=unit=>{
    const factor=effectActive(unit,'ultimateLaughBuffUntil')?1.25:effectActive(unit,'ultimateLaughDebuffUntil')?.8:1;
    return formerSpeed(unit)*factor;
  };

  // The active player Hero alone charges. Enemy heroes and monsters never do.
  const formerEffect=Battle.effect;
  Battle.effect=(actor,target,name,onImpact)=>{
    const s=Battle.state,hero=ensureState(),move=combatMoves[name];
    if(hero&&actor===hero&&move?.heroUltimate){
      return formerEffect(actor,target,name,()=>useUltimate(actor,name,target));
    }
    if(!onImpact)return formerEffect(actor,target,name,onImpact);
    return formerEffect(actor,target,name,()=>{
      const participants=[...Battle.allies(),...Battle.enemies()];
      const before=new Map(participants.map(u=>[u.id,u.hp]));
      onImpact();
      if(!s||Battle.state!==s||!hero)return;
      if(actor===hero&&move?.power>0&&!move.heroUltimate){
        const affected=Battle.targets(actor,move,target);
        const successful=affected.some(u=>(before.get(u.id)||0)>u.hp);
        if(successful)hero.ultimateCharge=clamp(hero.ultimateCharge+chargePerHit,0,maxCharge);
      }
      if(classId()==='beastTamer'&&actor!==hero&&(before.get(hero.id)||0)>hero.hp){
        hero.rage=clamp(hero.rage+1,0,maxRage);
      }
    });
  };

  // An ultimate can only be queued on the active, fully charged player Hero.
  const formerQueue=Battle.queue;
  Battle.queue=action=>{
    if(isUltimate(action?.move)){
      const hero=ensureState(),entry=spec();
      if(!hero||Battle.current()!==hero||hero.ultimateCharge<maxCharge||entry?.name!==action.move)return;
    }
    return formerQueue(action);
  };

  function createRing(hero){
    const entry=spec();if(!entry)return null;
    const ring=document.createElement('div');ring.className='hero-ultimate-display';
    const outer=document.createElement('div');
    outer.className='hero-ultimate-ring'+(hero.ultimateCharge>=maxCharge?' charged':'');
    outer.style.setProperty('--charge-angle',hero.ultimateCharge*3.6+'deg');
    outer.setAttribute('role','progressbar');
    outer.setAttribute('aria-label',entry.name+' charge');
    outer.setAttribute('aria-valuemin','0');
    outer.setAttribute('aria-valuemax','100');
    outer.setAttribute('aria-valuenow',String(hero.ultimateCharge));
    const inner=document.createElement('span');inner.className='hero-ultimate-ring-inner';
    const picture=document.createElement('img');picture.alt='';picture.src=ASSETS['typeLogo'+entry.type]||ASSETS.uiFist;
    inner.append(picture);outer.append(inner);ring.append(outer);
    const labels=document.createElement('div');labels.className='hero-ultimate-labels';
    const title=document.createElement('strong');title.textContent='ULTIMATE · '+entry.name;
    const progress=document.createElement('small');progress.textContent=hero.ultimateCharge>=maxCharge?'READY':hero.ultimateCharge+'% charged';
    labels.append(title,progress);
    if(classId()==='beastTamer'){
      const rage=document.createElement('small');rage.className='hero-rage-label';rage.textContent='Rage: '+hero.rage+'/'+maxRage;labels.append(rage);
    }
    ring.append(labels);return ring;
  }

  const formerRender=Battle.render;
  Battle.render=()=>{
    const hero=ensureState();
    formerRender();
    const s=Battle.state,entry=spec();
    if(!s||!hero||!entry||!game.battle)return;
    const card=battleRoot.querySelector('#battler-hero .vitals');
    if(card)card.append(createRing(hero));
    if(s.phase!=='pick'||s.tab!=='Moves'||s.pending||Battle.current()!==hero)return;
    const panel=battleRoot.querySelector('.battle-actions');
    if(!panel)return;
    const button=combatButton(
      hero.ultimateCharge>=maxCharge?'ULTIMATE · '+entry.name:'ULTIMATE · '+hero.ultimateCharge+'%',
      ()=>{
        if(hero.ultimateCharge<maxCharge)return;
        if(entry.targets==='self')Battle.queue({move:entry.name,target:hero});
        else{s.pending={move:entry.name};Battle.render();}
      },
      'hero-ultimate-button'+(hero.ultimateCharge>=maxCharge?' ready':''),
      hero.ultimateCharge<maxCharge
    );
    button.title=entry.description;
    button.setAttribute('aria-label',entry.name+'; '+hero.ultimateCharge+'% charged');
    panel.append(button);
  };

  // Custom visuals complement, rather than replace, existing move animation hooks.
  const formerVisual=Battle.moveVisual;
  Battle.moveVisual=(actor,target,name,duration)=>{
    if(!isUltimate(name))return formerVisual(actor,target,name,duration);
    const point=Battle.fxPoint(name==='Laugh Attack'?actor:target);
    if(!point)return()=>{};
    const effect=Battle.fxNode('hero-ultimate-fx hero-ultimate-fx-'+name.toLowerCase().replace(/\s+/g,'-'),point);
    effect.setAttribute('aria-hidden','true');
    for(let i=0;i<(name==='Infinity Slash'?10:name==='Berserker Claw'?3:6);i++){
      const stroke=document.createElement('i');
      stroke.style.setProperty('--stroke',String(i));
      effect.append(stroke);
    }
    const length=Math.max(300,duration);
    effect.style.setProperty('--ultimate-effect-time',length+'ms');
    const timer=setTimeout(()=>effect.remove(),length+100);
    return()=>{clearTimeout(timer);effect.remove();};
  };

  // The Summary shows the Hero's distinct Ultimate, not a fifth move slot.
  const formerSummary=Summary.render;
  Summary.render=()=>{
    formerSummary();
    if(Summary.id!=='hero')return;
    const entry=spec(),container=menuRoot.querySelector('.summary-body');
    if(!entry||!container)return;
    const note=document.createElement('section');note.className='hero-ultimate-summary';
    const title=document.createElement('h3');title.textContent='Signature Ultimate · '+entry.name;
    const desc=document.createElement('p');desc.textContent=entry.description;
    const info=document.createElement('small');info.textContent='Hero-exclusive · Charges 10% per successful damaging attack · Not an ordinary move slot';
    note.append(title,desc,info);container.append(note);
  };
})();