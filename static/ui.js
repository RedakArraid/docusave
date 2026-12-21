const $=s=>document.querySelector(s), app=$('#app'), modal=$('dialog')
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;")
const paths={
 family:'M15 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M3 21v-2a7 6 0 0 1 14 0v2M18 5a4 4 0 0 1 0 7M20 15l2 5',
 orders:'M3 5h18v14H3zM3 10h18M6 15h4',
 partners:'M2 21h20M4 17V9m5 8V9m6 8V9m5 8V9M2 7l10-5 10 5Z',
 admin:'M3 21V10h4v11zM10 21V3h4v18zM17 21V7h4v14z',
 collect:'M3 11a9 9 0 0 1 16-5l2 3M21 3v6h-6M21 13A9 9 0 0 1 5 18l-2-3M3 21v-6h6',
 employer:'M3 21V4h12v17M15 10h6v11H2M7 8h4M7 12h4M7 16h4',
 shield:'M12 2 3 6v6q0 6 9 10 9-4 9-10V6Z M8 12l3 3 5-6',
 home:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
 folder:'M2 6q0-2 2-2h6l3 3h7q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z M2 10h20',
 star:'m12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
 inbox:'M2 14l4-10h12l4 10v6H2z M2 14h6l2 3h4l2-3h6',
 share:'M8 11l8-5M8 13l8 5 M8 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0 M22 5a3 3 0 1 0-6 0 3 3 0 0 0 6 0 M22 19a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
 trash:'M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15M10 10v7m4-7v7',
 clock:'M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0M12 6v6l4 2',
 user:'M17 7a5 5 0 1 0-10 0 5 5 0 0 0 10 0 M3 22v-2q0-5 9-5t9 5v2',
 logout:'M10 3H3v18h7M8 12h13m-5-5 5 5-5 5',plus:'M12 4v16M4 12h16',
 down:'M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5',menu:'M3 5h18M3 12h18M3 19h18',close:'M5 5l14 14M5 19 19 5'
}
const icon=k=>`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k]}"/></svg>`
const brand=`<div class="brand">${icon('shield')}Docusave</div>`
const nav={home:'Vue d’ensemble',folder:'Mes documents',inbox:'Réceptions',star:'Favoris',collect:'Collecte automatique',share:'Partages et envois',shield:'Signatures et archives',employer:'Portail employeur',family:'Famille',partners:'Organismes',orders:'Abonnements',admin:'Administration',clock:'Activité',trash:'Corbeille',user:'Mon compte'}
const btn=(a,t,c='',k='',title='')=>`<button type="button" class="${c}" data-action="${a}" ${title?`aria-label="${title}" title="${title}"`:''}>${k?icon(k):''}${t}</button>`
const add=btn('upload','Ajouter un document','primary','plus')
const date=t=>new Date(t*1000).toLocaleDateString(state?.country.locale||'fr-FR',{timeZone:state?.country.timezone,day:'numeric',month:'short',year:'numeric'})
const stamp=t=>new Date(t*1000).toLocaleString(state?.country.locale||'fr-FR',{timeZone:state?.country.timezone})
const size=n=>n<1048576?Math.ceil(n/1024)+' Ko':(n/1048576).toFixed(1)+' Mo'
const options=(items,v)=>items.map(x=>`<option ${x===v?'selected':''}>${esc(x)}</option>`).join('')
let state,page='home',category='',query='',sort='Plus récents',timer
function notice(s){
 const el=$('#notice')
 ;(modal.open?modal:document.body).append(el)
 el.textContent=s
 clearTimeout(timer)
 timer=setTimeout(()=>el.textContent='',4000)
}
function popup(title,body){
 document.body.append($('#notice'))
 modal.innerHTML=`<div class="bar"><h2>${esc(title)}</h2>${btn('close','','','close','Fermer')}</div>${body}`
 if(!modal.open)modal.showModal()
}
modal.addEventListener('close',()=>{
 if(!modal.open){
  document.body.append($('#notice'))
  modal.replaceChildren()
  plannedBatch=null
 }
})
async function api(url,body,binary=false,headers={}){
 const r=await fetch('/api/'+url,body===undefined?{}:{method:'POST',headers:{...headers,'X-Docusave':'1','Content-Type':body instanceof File?'application/octet-stream':'application/json'},body:body instanceof File?body:JSON.stringify(body)})
 if(!r.ok){
  if(r.status===401){modal.close();auth();throw Error('Connectez-vous pour continuer')}
  let msg=(await r.json().catch(()=>({}))).detail
  throw Error(typeof msg==='string'?msg:r.status===413?'Fichier trop volumineux':'Requête impossible')
 }
 return binary?r:r.json()
}
function landing(body){
 app.innerHTML=`<div class="auth"><section class="intro"><div>${brand}<img src="/vault.svg" alt=""><h1>Vos papiers, à portée de main.</h1><p>Du premier contrat au dernier bulletin de paie, retrouvez vos documents professionnels et personnels au même endroit.</p></div></section><section class="access">${body}</section></div>`
}
function auth(register=false){
 state=null;ocrHits=[];plannedBatch=null;page='home';query=category=''
 landing(`<h1>${register?'Créer mon espace':'Bon retour'}</h1><p>${register?'Aucune invitation employeur nécessaire.':'Connectez-vous à votre espace personnel.'}</p>
 <form data-form="${register?'register':'login'}"><label>${config.country.prefix&&(!register||config.sms)?'E-mail ou téléphone ('+esc(config.country.prefix)+')':'Adresse e-mail'}<input name="email" required autocomplete="username"></label>
 ${register&&config.sms?btn('sms','Recevoir le code SMS')+'<label>Code SMS si inscription par téléphone<input name="sms" inputmode="numeric" autocomplete="one-time-code"></label>':''}
 <label>Mot de passe<input name="password" type="password" minlength="12" maxlength="256" required autocomplete="${register?'new':'current'}-password"></label>
 <small>12 caractères minimum. ${register?'Vérifiez votre adresse pour permettre la récupération du compte.':''}</small>
 ${register?'':otpField(true)}
 <button class="primary">${register?'Créer mon compte':'Se connecter'}</button></form>
 ${register?'':btn('forgot','Mot de passe oublié ?')}
 ${btn(register?'login':'register',register?'J’ai déjà un compte':'Créer un compte')}`)
}
async function refresh(){
 state=await api('state')
 const used=state.docs.reduce((a,b)=>a+b.size,0)
 app.innerHTML=`<aside>${btn('menu','Fermer','mobile','close')}${brand}${Object.entries(nav).filter(([k])=>(k!=='employer'||state.pro.allowed)&&(k!=='admin'||state.launch.admin)).map(([k,t])=>btn('nav:'+k,t,page===k?'active':'',k)).join('')}
 <div class="spacer"></div><section><small>Stockage utilisé</small><progress max="${state.quota}" value="${used}"></progress><small>${size(used)} sur ${size(state.quota)}</small></section>
 ${btn('logout','Déconnexion','','logout')}</aside>
 <div class="workspace"><header>${btn('menu','','mobile','menu','Menu')}<input type="search" aria-label="Rechercher" id="search" placeholder="Rechercher un document, un émetteur…" value="${esc(query)}">
 ${btn('nav:user',`<b>${esc(state.email[0].toUpperCase())}</b>`,'','','Mon compte')}</header><section class="wrap"></section></div>`
 $('#search').oninput=e=>searchText(e.target.value)
 render()
}
const empty=s=>`<div class="empty">${icon('folder')}<p>${s}</p></div>`
const panel=s=>`<section class="panel">${s}</section>`
function render(){
 const {docs,shares,sent,events,email,code,categories}=state
 const active=docs.filter(d=>!d.trash)
 const pending=active.filter(d=>d.delivery&&!d.ack).length
 const target=$('.wrap')
 document.querySelectorAll('aside button').forEach(b=>b.classList.toggle('active',b.dataset.action==='nav:'+page))
 target.innerHTML=`<div class="bar"><h1>${nav[page]}</h1>${page==='folder'?add:''}</div>`
 if(['family','orders','admin','partners'].includes(page)){launchPage(target,page);return}
 if(page==='collect'){collectionPage(target);return}
 if(page==='shield'||page==='employer'){target.innerHTML+=businessPage();return}
 if(page==='home'){
  const soon=active.filter(d=>d.due&&Date.parse(d.due)<=Date.now()+30*86400000)
  target.innerHTML=`<div class="hero"><div><div class="tag">Mon espace personnel${state.country.label?' · '+esc(state.country.label):''}</div><h1>Mon coffre documentaire</h1>
  <p>${active.length} document(s) · ${pending} réception(s) à confirmer</p>${add}</div><img src="/vault.svg" alt=""></div>
  <h2>Mes dossiers</h2><div class="tiles">${categories.map((c,i)=>`<button data-action="cat:${i}"><span class="folder">${icon('folder')}</span>${c}<small>${active.filter(d=>d.cat===c).length} document(s)</small></button>`).join('')}</div>
  ${soon.length?'<h2>Échéances passées ou dans les 30 jours</h2>'+panel(soon.map(row).join('')):''}
  <div class="bar"><h2>Documents récents</h2>${btn('nav:folder','Tout voir →')}</div>${panel(active.slice(0,5).map(row).join('')||empty('Ajoutez votre premier document pour le retrouver ici.'))}`
  return
 }
 if(page==='user'||page==='inbox')target.innerHTML+=`<section class="panel box"><h2>Mon code de réception</h2><p>Communiquez ce code à un expéditeur de confiance pour recevoir des documents. Il ne donne aucun accès à vos fichiers.</p>
 <code>${esc(code)}</code><div class="actions">${btn('copycode','Copier','outline')}${btn('rotate','Renouveler')}</div></section>`
 if(page==='user'){
  target.innerHTML+=securityPanel()
  target.innerHTML+=`<section class="panel box"><h2>${esc(email)}</h2><p>Téléchargez une archive de tous vos documents hors corbeille. Le ZIP n’est pas chiffré.</p><a class="primary" href="/api/export">${icon('down')}Exporter en ZIP</a></section>
  <section class="panel box"><h2>Sécurité du compte</h2><p>Modifier le mot de passe ferme toutes vos sessions.</p>
  <div class="actions">${btn('password','Modifier mon mot de passe','outline')}${btn('remove','Supprimer mon compte','danger')}</div></section>`
  return
 }
 if(page==='clock'){
  target.innerHTML+=panel(events.map(e=>`<div class="row"><span class="title">${esc(e.action)}<small>${stamp(e.t)}</small></span></div>`).join('')||empty('Aucune activité'))
  return
 }
 if(page==='share'){
  target.innerHTML+='<h2>Liens actifs · un téléchargement</h2>'+panel(shares.map(s=>`<div class="row"><span class="title">${esc(s.name)}<small>Expire le ${stamp(s.expires)}</small></span>${btn('revoke:'+s.id,'Révoquer','danger')}</div>`).join('')||empty('Aucun lien actif'))+
  '<h2>Copies envoyées</h2>'+panel(sent.map(s=>`<div class="row"><span class="title">${esc(s.name)}<small>Envoi le ${stamp(s.sent)} · ${s.acknowledged?'Réception confirmée le '+stamp(s.acknowledged):'En attente'}</small><small>SHA-256 · ${s.digest}</small></span></div>`).join('')||empty('Aucun envoi'))
  return
 }
 if(page==='trash')target.innerHTML+='<p>La corbeille occupe de l’espace. Les liens sont révoqués dès la mise à la corbeille.</p>'
 if(page==='inbox')target.innerHTML+='<p>Seuls les envois du portail employeur portent la mention Portail employeur.</p>'
 let list=docs.filter(d=>Boolean(d.trash)===(page==='trash')&&(page!=='star'||d.favorite)&&(page!=='inbox'||d.delivery)&&(!category||d.cat===category)&&(ocrHits.includes(d.id)||[d.name,d.source,d.cat].join(' ').toLowerCase().includes(query.trim().toLowerCase())))
 if(sort==='Nom')list.sort((a,b)=>a.name.localeCompare(b.name,'fr'))
 if(sort==='Plus anciens')list.reverse()
 target.innerHTML+=`<div class="bar"><strong>${list.length} résultat(s)</strong><div class="tools"><select aria-label="Catégorie" id="category"><option value="">Tous les dossiers</option>${options(categories,category)}</select><select id="sort" aria-label="Trier">${options(['Plus récents','Plus anciens','Nom'],sort)}</select></div></div>`+panel(list.map(row).join('')||empty('Aucun document à afficher'))
 $('#category').onchange=e=>{category=e.target.value;render()}
 $('#sort').onchange=e=>{sort=e.target.value;render()}
}
function row(d){
 return `<div class="row"><span class="file ${d.ext==='pdf'?'':'pic'}">${d.ext.toUpperCase()}</span>
 <button class="title" data-action="view:${d.id}">${esc(d.name)}<small>${esc(d.source)} · ${size(d.size)} ${d.due?' · Échéance '+esc(d.due):''} ${d.delivery?(d.ack?' · Confirmé':' · À confirmer'):''}</small></button>
 <span class="chip">${esc(d.cat)}</span><small class="date">${date(d.created)}</small>
 ${d.trash?btn('restore:'+d.id,'Restaurer'):btn('favorite:'+d.id,d.favorite?'★':'☆','star','','Favori')}
 <a aria-label="Télécharger" href="/api/file/${d.id}">${icon('down')}</a></div>`
}
function form(action,fields,label){
 return `<form data-form="${action}">${fields}<button class="primary">${label}</button></form>`
}
function editor(d){
 popup(d?'Modifier le document':'Ajouter des documents',form(d?'edit:'+d.id:'upload',
 (d?`<label>Nom<input name="name" required maxlength="120" value="${esc(d.name)}"></label>`:
 '<label>PDF, JPEG ou PNG · 15 Mo par fichier<input type="file" name="files" multiple required accept=".pdf,.jpg,.jpeg,.png"></label>')+
 `<label>Dossier<select name="cat">${options(state.categories,d?.cat||category||'Personnel')}</select></label>
 <label>Émetteur<input name="source" ${d?.delivery?"readonly":""} required maxlength="120" value="${esc(d?.source||'Moi')}"></label>
 <label>Échéance facultative<input type="date" name="due" value="${esc(d?.due)}"></label>`,d?'Enregistrer':'Importer'))
}
function view(d){
 const b=(a,t,c='outline')=>btn(a+':'+d.id,t,c)
 const url='/api/file/'+d.id
 popup(d.name,`<p>${esc(d.cat)} · ${esc(d.source)} · ${date(d.created)} · ${size(d.size)}</p>
 ${d.ext==='pdf'?`<iframe title="Aperçu PDF" src="${url}?preview=true"></iframe>`:`<img alt="Aperçu" src="${url}?preview=true">`}
 <details><summary>Empreinte SHA-256</summary><code>${d.hash}</code></details>
 ${d.payroll?'<p>Portail employeur · envoi par un compte employeur habilité.</p>':d.delivery?'<p>Copie reçue · identité de l’expéditeur non vérifiée. La confirmation vaut accusé de réception uniquement.</p>':''}
 <div class="actions"><a class="primary" href="${url}">Télécharger</a>
 ${d.trash?b('restore','Restaurer')+b('delete','Supprimer définitivement','danger'):
 (d.delivery&&!d.ack?b('ack','Confirmer la réception'):'')+b('edit','Modifier')+b('share','Créer un lien')+b('send','Envoyer une copie')+extraButtons(d,b)+(state.launch.jin&&d.ext==='pdf'?b('jin','Analyser avec JIN'):'')+b('trash','Corbeille','danger')}</div>`)
}
async function act(key){
 const [a,i]=key.split(':')
 const d=state?.docs.find(x=>x.id===Number(i))
 if(a==='close')return modal.close()
 if(await launchAction(key,d))return
 if(await sourceAction(a,i))return
 if(await proAction(a,i,d))return
 if(a==='menu')return $('aside').classList.toggle('open')
 if(a==='register'||a==='login')return auth(a==='register')
 if(a==='redeem'){
  const r=await api('redeem',{token:location.hash.slice(1)},true)
  const link=document.createElement('a')
  link.href=URL.createObjectURL(await r.blob())
  link.download=decodeURIComponent(r.headers.get('Content-Disposition').split("''")[1])
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),60000)
  landing('<h1>Téléchargement lancé</h1><p>Ce lien est désormais désactivé.</p><a href="/">Accéder à Docusave</a>')
  return
 }
 if(a==='password'||a==='remove'){
  const remove=a==='remove'
  return popup(remove?'Supprimer mon compte':'Modifier mon mot de passe',form(a,
   '<label>Mot de passe actuel<input name="current" type="password" autocomplete="current-password" required></label>'+
   (state.pro.mfa?otpField():'')+(remove?'<p>Suppression définitive de votre espace et de vos liens. Les copies et traces d’envoi chez vos correspondants seront conservées.</p><label>Recopiez votre identifiant<input type="text" name="confirm" required></label>':
   '<label>Nouveau mot de passe<input name="new" type="password" autocomplete="new-password" minlength="12" maxlength="256" required></label>'),
   remove?'Supprimer définitivement':'Modifier et me déconnecter'))
 }
 if(a==='logout'){await api('logout',{});return auth()}
 if(a==='nav'||a==='cat'){
  page=a==='cat'?'folder':i;category=a==='cat'?state.categories[i]:''
  query='';ocrHits=[];$('#search').value='';$('aside').classList.remove('open')
  render();window.scrollTo(0,0);return
 }
 if(a==='upload'||a==='edit')return editor(d)
 if(a==='view')return view(d)
 if(a==='share')return popup('Créer un lien',form(key,'<p>Toute personne qui possède ce lien peut télécharger le fichier une fois. Vous pourrez le révoquer dans Partages et envois.</p><label>Validité<select name="days"><option value="1">24 heures</option><option value="7">7 jours</option><option value="30">30 jours</option></select></label>','Générer le lien'))
 if(a==='send')return popup('Envoyer une copie',form(key,'<p>Vérifiez le code avec le destinataire. La copie lui appartiendra et ne pourra plus être révoquée. Votre adresse e-mail sera visible.</p><label>Code de réception<input name="code" required></label>','Envoyer définitivement'))
 if(a==='copy'||a==='copycode'){
  await navigator.clipboard.writeText(a==='copy'?$('#link').value:state.code)
  return notice('Copié')
 }
 if(a==='delete'&&!confirm('Supprimer définitivement ce fichier ?'))return
 if(a==='rotate'&&!confirm('Invalider votre ancien code ?'))return
 await api(a==='rotate'?a:a==='revoke'?'revoke/'+i:`doc/${i}/${a}`,{})
 modal.close();await refresh()
}
document.addEventListener('click',async e=>{
 const el=e.target.closest('[data-action]')
 if(!el)return
 el.disabled=true
 try{await act(el.dataset.action)}catch(err){notice(err.message)}finally{el.disabled=false}
})
document.addEventListener('submit',async e=>{
 e.preventDefault()
 const f=e.target,submit=f.querySelector('button:not([type=button])'),fd=new FormData(f),data=Object.fromEntries(fd)
 const [a,i]=f.dataset.form.split(':')
 submit.disabled=true
 try{
  if(a==='addsource'){
   const result=await api('collectors',{...data,consent:data.consent==='on'})
   showCredential(result.value);render();return
  }
  if(await launchSubmit(a,i,data))return
  if(await proSubmit(a,i,data))return
  if(a==='password'||a==='remove'){
   await api('account/'+a,data)
   modal.close();auth();notice(a==='remove'?'Compte supprimé':'Mot de passe modifié');return
  }
  if(a==='login'||a==='register')await api('auth/'+a,data)
  else if(a==='upload'){
   const errors=[]
   delete data.files
   for(const file of fd.getAll('files')){
    data.name=file.name.replace(/\.[^.]+$/,'')
    try{
     if(file.size>15*1024**2)throw Error('Plus de 15 Mo')
     await api('upload',file,false,{'X-Document':encodeURIComponent(JSON.stringify(data))})
    }catch(err){errors.push(esc(file.name+' · '+err.message))}
   }
   await refresh()
   if(errors.length)return popup('Fichiers non importés',errors.join('<br>'))
   modal.close();notice('Import terminé');return
  }else if(a==='share'){
   const token=await api('doc/'+i+'/share',{days:Number(data.days)})
   popup('Lien à usage unique',`<p>Copiez-le avant de fermer cette fenêtre.</p><input aria-label="Lien" id="link" readonly value="${location.origin}/#${token}">${btn('copy','Copier le lien','primary')}`)
   return await refresh()
  }else await api(`doc/${i}/${a}`,data)
  modal.close();await refresh()
 }catch(err){notice(err.message)}finally{submit.disabled=false}
})
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('aside')?.classList.remove('open')})
window.addEventListener('hashchange',()=>location.reload())
if(location.hash)landing(`<h1>Document partagé</h1><p>Le lien est valable une seule fois. Vérifiez l’origine du document avant de l’ouvrir.</p>${btn('redeem','Télécharger','primary','down')}`)
else {
 if(new URLSearchParams(location.search).has('payment')){page='orders';history.replaceState(null,'','/')}
 if(location.search==='?identity=return'){page='user';history.replaceState(null,'','/')}
 api('country').then(r=>config=r).catch(()=>{}).finally(()=>refresh().catch(err=>{if(!$('.auth'))notice(err.message)}))
}
