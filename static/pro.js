function otpField(optional=false){
 return `<label>Code d’authentification ou de secours${optional?' (si activé)':''}<input name="otp" autocomplete="one-time-code" ${optional?'':'required'}></label>`
}
const currentPassword=()=>'<label>Mot de passe actuel<input name="current" type="password" autocomplete="current-password" required></label>'
const emailInput=()=>'<label>Adresse e-mail<input name="email" type="email" required></label>'
const tokenInput=()=>'<label>Code reçu par e-mail<input name="token" autocomplete="one-time-code" required></label>'
function securityPanel(){
 const p=state.pro
 const status={none:'Non contrôlée',requires_input:'À compléter',processing:'En cours',verified:'Vérifiée',canceled:'Annulée'}
 return `<section class="panel box"><div class="tag">Accès et identité</div>
 ${state.email.startsWith('+')?'<p>Téléphone vérifié à l’inscription. La récupération par e-mail est indisponible.</p>':`<div class="row"><div class="title">Adresse e-mail<small>${p.verified?'Vérifiée':p.mail?'À confirmer':'Relais SMTP non configuré'}</small></div>
 ${p.mail&&!p.verified?btn('verify','Vérifier','outline'):''}</div>`}
 <div class="row"><div class="title">Double authentification<small>${p.mfa?'Activée':'Ajoutez un code temporaire à la connexion.'}</small></div>
 ${p.mfa?btn('disable','Désactiver','outline'):btn('start','Activer','primary')}</div>
 <div class="row"><div class="title">Identité · Stripe Identity<small>${p.services.stripe?(status[p.identity.status]||'À vérifier')+(!p.identity.live&&p.identity.status!=='none'?' · simulation':''):'Service non configuré'}</small></div>
 ${p.services.stripe&&p.verified?btn('identity',p.identity.status==='none'?'Commencer':'Actualiser','outline'):''}</div></section>`
}
function businessPage(){
 const p=state.pro
 if(page==='shield')return `<section class="panel box"><h2>Conservation et traçabilité</h2>
 <p>${p.services.lock?'Rétention S3 Object Lock de '+p.retention+' jours. Ouvrez un fichier pour l’archiver.':'Archivage verrouillé non configuré.'} Le rapport signé contient vos événements et les empreintes des fichiers. Il ne constitue pas un certificat de conformité.</p>
 <a class="outline" href="/api/audit">${icon('down')}Exporter mon rapport signé</a></section>
 <h2>Archives</h2>${panel(p.archives.map(r=>`<div class="row"><span class="title">${esc(state.docs.find(d=>d.id===r.doc)?.name||'Document '+r.doc)}<small>Fin de rétention · ${stamp(r.expires)}</small></span><a href="/api/archive/${r.ref}">Vérifier et exporter</a></div>`).join('')||empty('Aucune archive'))}
 <h2>Demandes de signature</h2>${panel(p.signatures.map(s=>`<div class="row"><span class="title">${esc(s.name)}<small>${esc(s.signer)} · ${esc(s.status)} ${s.live?'':'· test'}</small></span>${s.signed?btn('view:'+s.signed,'Consulter'):btn('sync:'+esc(s.ref),'Actualiser','outline')}</div>`).join('')||empty(p.services.sign?'Ouvrez un PDF pour demander une signature.':'Dropbox Sign non configuré'))}`
 if(page==='employer')return `<section class="panel box"><div class="tag">Distribution de la paie</div><h2>Un PDF par salarié</h2>
 ${p.employer?`<p>Importez les PDF dans Paie. Pour chaque ligne, indiquez l’identifiant du bulletin, l’adresse vérifiée et le code de réception. Limite de 100 lignes.</p>${btn('batch','Préparer un lot','primary','plus')}`:'<p>Accès réservé aux comptes habilités avec adresse vérifiée, double authentification et contrôle d’identité réel.</p>'+btn('nav:user','Vérifier mon compte','outline')}</section>
 <h2>Bulletins disponibles</h2>${panel(state.docs.filter(d=>d.cat==='Paie'&&d.ext==='pdf'&&!d.delivery&&!d.trash).map(d=>`<div class="row"><b>#${d.id}</b>${btn('view:'+d.id,esc(d.name),'title')}</div>`).join('')||empty('Aucun bulletin disponible'))}
 <h2>Suivi des envois</h2>${panel(p.batches.map(r=>`<div class="row"><span class="title">${esc(r.label)} · ${esc(r.name)}<small>${esc(r.receiver)} · ${r.acknowledged?'Confirmé le '+stamp(r.acknowledged):'Envoyé le '+stamp(r.sent)}</small></span></div>`).join('')||empty('Aucun lot envoyé'))}`
}
function extraButtons(d,b){
 const p=state.pro
 return (p.services.ocr?b('ocr',p.indexed.includes(d.id)?'Lire le texte':'Reconnaître le texte'):'')+
 (p.services.sign&&d.ext==='pdf'?b('sign','Demander une signature'):'')+
 (p.services.lock?b('archive','Archiver'):'')
}
async function proAction(a,i,d){
 const p=state?.pro
 switch(a){
 case 'forgot':
  popup('Mot de passe oublié',form('recover',emailInput(),'Demander un code'));break
 case 'verify':
  await api('email/request',{})
  popup('Vérifier mon adresse',form('confirm',tokenInput(),'Confirmer'));break
 case 'start': case 'disable':
  popup('Double authentification',form(a,currentPassword()+(a==='disable'?otpField():''),a==='start'?'Configurer':'Désactiver'));break
 case 'identity':{
  const fresh=['none','canceled'].includes(p.identity.status)||(!p.identity.live&&p.identity.status==='verified')
  if(fresh&&!confirm('Continuer chez Stripe pour faire vérifier une pièce d’identité ?'))break
  const result=await api('identity/'+(fresh?'start':'status'),{})
  if(result.url)location.assign(result.url)
  else await refresh()
  break
 }
 case 'sync':
  await api('signature/'+encodeURIComponent(i),{});await refresh();break
 case 'sign':
  popup('Signature · '+(p.services.live?'envoi réel':'mode test'),form('sign:'+i,
   '<p>Dropbox Sign recevra le PDF et les coordonnées du signataire. Vérifiez le destinataire avant l’envoi.</p><label>Nom du signataire<input name="name" required></label>'+emailInput(),'Transmettre à Dropbox Sign'));break
 case 'archive':
  popup('Verrouiller une archive',form('archive:'+i,`<p>La copie chiffrée restera verrouillée au moins ${p.retention} jours, même en cas de suppression du compte. Téléchargez votre preuve avant de fermer votre compte.</p>${otpField()}`,'Confirmer la rétention de '+p.retention+' jours'));break
 case 'ocr':{
  notice('Lecture du document…')
  const text=await api('ocr/'+i,{})
  popup('Texte reconnu',`<p>Les cinq premières pages au maximum sont lues. Vérifiez le texte avant réutilisation.</p><pre>${esc(text)}</pre>`)
  await refresh();notice('Texte disponible dans la recherche');break
 }
 case 'batch':
  popup('Préparer la distribution',form('plan',`<label>Nom du lot<input name="label" required placeholder="Paie de décembre"></label>
  <label>Lignes séparées par un retour à la ligne<textarea name="lines" required rows="7" placeholder="42;prenom@example.org;code_de_reception"></textarea></label>
  <small>Format · identifiant PDF ; e-mail ; code de réception</small>`,'Vérifier le lot'));break
 default:return false
 }
 return true
}
let plannedBatch
async function proSubmit(a,i,data){
 switch(a){
 case 'recover':
  await api('recovery/request',data)
  popup('Réinitialisation',form('reset',`<p>Si cette adresse est vérifiée, un code valable 15 minutes lui sera envoyé.</p><input type="hidden" name="email" value="${esc(data.email)}">${tokenInput()}${otpField(true)}
  <label>Nouveau mot de passe<input name="new" type="password" minlength="12" required></label>`,'Réinitialiser'));return true
 case 'reset':
  await api('recovery/confirm',data);modal.close();auth();notice('Mot de passe réinitialisé');return true
 case 'confirm':await api('email/confirm',data);break
 case 'start':{
  const result=await api('factor/start',data)
  popup('Configurer mon application',form('finish',`<p>Ajoutez cette clé à votre application d’authentification en mode temporel (TOTP). Elle expire dans dix minutes.</p>
  <code>${esc(result.key)}</code>${currentPassword()}${otpField()}`,'Activer la protection'));return true
 }
 case 'finish':{
  const result=await api('factor/finish',data)
  popup('Codes de secours',`<p>Conservez ces codes hors de Docusave. Chacun fonctionne une seule fois. Cette liste ne sera plus affichée.</p><pre>${result.codes.join('\n')}</pre>${btn('close','J’ai enregistré mes codes','primary')}`)
  await refresh();return true
 }
 case 'disable':await api('factor/disable',data);break
 case 'sign':await api('sign/'+i,data);page='shield';break
 case 'archive':await api('archive/'+i,{...data,days:state.pro.retention});page='shield';break
 case 'plan':{
  const items=data.lines.trim().split(/\r?\n/).map(line=>{
   const parts=line.split(';').map(v=>v.trim())
   if(parts.length!==3||!parts.every(Boolean))throw Error('Chaque ligne doit contenir trois champs')
   return {doc:Number(parts[0]),email:parts[1],code:parts[2]}
  })
  plannedBatch={label:data.label,items}
  const review=items.map(item=>{
   const doc=state.docs.find(d=>d.id===item.doc&&d.cat==='Paie'&&!d.trash&&!d.delivery&&d.ext==='pdf')
   if(!doc)throw Error('Bulletin inconnu : '+item.doc)
   return `<p>${esc(doc.name)} → ${esc(item.email)}</p>`
  }).join('')
  popup('Contrôle avant envoi',form('distribute',`<h3>${esc(data.label)}</h3>${review}<strong>Les copies seront définitives.</strong>${otpField()}`,'Envoyer '+items.length+' bulletin(s)'));return true
 }
 case 'distribute':
  await api('payroll',{...plannedBatch,...data});plannedBatch=null;break
 default:return false
 }
 modal.close();await refresh();notice('Opération terminée');return true
}
let ocrHits=[],searchTimer
function searchText(value){
 query=value;category='';page='folder';ocrHits=[];render()
 clearTimeout(searchTimer)
 if(query.trim().length<2||!state.pro.indexed.length)return
 searchTimer=setTimeout(async()=>{
  try{
   const ids=await api('search',{query:value})
   if(state&&page==='folder'&&query===value){ocrHits=ids;render()}
  }catch(err){notice(err.message)}
 },300)
}
