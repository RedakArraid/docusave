let config={country:{},sms:false}
const section=(title,body)=>`<section class="panel box"><h2>${esc(title)}</h2>${body}</section>`
const cards=(items,draw)=>items.map(draw).join('')||'<p>Aucun élément pour le moment.</p>'
const labeled=(title,detail,buttons='')=>`<div class="row"><div class="title">${esc(title)}<small>${esc(detail)}</small></div><div class="inline-actions">${buttons}</div></div>`
function familyScreen(info){
 const docs=state.docs.filter(d=>!d.trash)
 return section('Inviter un bénéficiaire',`<p>Demandez son code de réception à votre proche. Après son accord, choisissez chaque document à partager. Les copies déjà téléchargées restent chez le bénéficiaire.</p>${btn('invite','Inviter une personne','primary')}`)+
 section('Mes bénéficiaires',cards(info.mine,m=>{
   const shared=docs.filter(d=>m.docs.includes(d.id))
   return labeled(m.label,m.accepted?shared.length+' fichier(s) partagé(s)':'Invitation en attente',
     (m.accepted?btn('grant:'+m.id,'Partager','outline'):'')+btn('unlink:'+m.id,'Retirer','danger'))+
     shared.map(d=>labeled(d.name,'Accès en lecture',btn(`ungrant:${m.id}:${d.id}`,'Révoquer','danger'))).join('')
 }))+
 section('Partagés avec moi',cards(info.incoming,m=>labeled(m.email,m.accepted?'Accès accepté':'Nouvelle invitation',
   (m.accepted?'':btn('acceptFamily:'+m.id,'Accepter','primary'))+btn('unlink:'+m.id,'Quitter','outline'))+
   m.docs.map(d=>labeled(d.name,d.ext,`<a href="/api/family/file/${d.id}">Télécharger</a>`)).join('')))
}
function partnersScreen(info){
 const directory=info.directory.map(d=>`<option value="${d.id}">${esc(d.email)}</option>`).join('')
 const accept=directory?form('mandate',`<label>Organisme habilité<select name="partner">${directory}</select></label>
 <label>Dossier autorisé<select name="cat">${options(state.categories,'Personnel')}</select></label>
 <label class="accept"><input name="consent" type="checkbox" required>J’autorise cet organisme à connaître mon identifiant et à déposer des pièces dans ce dossier.</label>`,'Demander un rattachement'):'<p>Aucun organisme habilité disponible.</p>'
 return section('Autoriser un organisme','<p>Les organismes peuvent déposer des documents. Ils ne peuvent pas consulter votre coffre.</p>'+accept)+
 section('Mes autorisations',cards(info.mine,r=>labeled(r.email,r.cat+(r.accepted?' · actif':' · en attente'),btn('removePartner:'+r.id,'Révoquer','danger'))))+
 (state.launch.partner?section('Portail partenaire',cards(info.requests,r=>labeled(r.email,r.cat+' · mandat '+r.id,
   (r.accepted?btn('deliver:'+r.id,'Déposer','primary'):btn('acceptPartner:'+r.id,'Accepter','outline'))+btn('removePartner:'+r.id,'Retirer','danger'))))+
 section('Historique des dépôts',cards(info.history,r=>labeled(r.name,`Mandat ${r.mandate} · ${r.ref} · ${stamp(r.sent)}`))):'')
}
function billingScreen(items){
 const c=state.country,s=state.launch.subscription
 return section('Mon abonnement',`<p>${esc(s.plan)} · ${size(state.quota)} ${s.expires?'· jusqu’au '+stamp(s.expires):''}</p>
 <p>Les offres payantes durent 30 jours, sans prélèvement automatique. À l’expiration, vos documents restent accessibles. Les imports sont bloqués si votre espace dépasse le quota.</p>`)+
 section('Mobile Money',`<p>${state.launch.checkout?esc(c.wallets.join(' · '))+' selon disponibilité au guichet.':'Paiement non configuré pour cette instance.'}</p>`+
 cards(Object.entries(c.plans),([name,[amount,mb]])=>labeled(name+' · '+mb/1024+' Go',amount+' '+c.currency+' / 30 jours',
   state.launch.checkout&&(!s.expires||s.plan===name)?btn('pay:'+name,s.expires?'Prolonger':'Choisir','primary'):'')))+
 section('Mes paiements',cards(items,item=>labeled(item.plan+' · '+item.amount+' '+item.currency,stamp(item.created)+' · '+(item.paid?'Payé':'En attente'),
   item.paid?'':btn('checkPay:'+item.ref,'Vérifier','outline'))))
}
function adminScreen(d){
 return `<div class="stats">${[['Comptes',d.accounts],['Abonnements',d.subscriptions],['Partenaires',d.partners],['Encaissements',d.revenue+' '+state.country.currency]].map(([label,value])=>section(label,`<strong>${esc(value)}</strong>`)).join('')}</div>`+
 section('Comptes et habilitations',cards(d.accounts_list,x=>labeled(x.email,(x.expires>Date.now()/1000?x.plan+' · '+date(x.expires):'Gratuit')+(x.verified?' · vérifié':'')+(x.enabled?' · partenaire':''),
   x.email===state.email?'':btn('assign:'+x.id,'Offre','outline')+btn('role:'+x.id+':'+(x.enabled?'0':'1'),x.enabled?'Révoquer':'Habiliter'))))+
 section('Transactions récentes',cards(d.orders,x=>labeled(x.ref,x.plan+' · '+x.amount+' '+x.currency+' · '+(x.paid?'Payé':'En attente'))))
}
async function launchPage(target,k){
 const screens={family:familyScreen,partners:partnersScreen,orders:billingScreen,admin:adminScreen}
 const el=document.createElement('div')
 target.append(el)
 el.textContent='Chargement…'
 try{
  const result=await api(k)
  if(el.isConnected&&page===k)el.innerHTML=screens[k](result)
 }catch(e){el.textContent=e.message}
}
async function launchAction(key,d){
 const [a,i,arg]=key.split(':')
 const action=async(path,data={})=>{await api(path,data);await refresh()}
 switch(a){
 case 'sms':
   await api('sms',{phone:$('[name=email]').value});notice('Consultez vos SMS.');break
 case 'invite':
   popup('Inviter un bénéficiaire',form('invite','<label>Nom du proche<input name="label" required maxlength="80"></label><label>Code de réception<input name="code" required></label>','Envoyer l’invitation'));break
 case 'grant':{
   const list=state.docs.filter(doc=>!doc.trash).map(doc=>`<option value="${doc.id}">${esc(doc.name)}</option>`).join('')
   if(!list){notice('Ajoutez un document au coffre.');break}
   popup('Accorder la lecture',form('grant:'+i,`<label>Document<select name="doc">${list}</select></label>`,'Partager'));break
 }
 case 'ungrant':await action(`family/${i}/revoke`,{doc:Number(arg)});break
 case 'acceptFamily':await action(`family/${i}/accept`);break
 case 'unlink':if(confirm('Supprimer ce lien familial et ses accès ?'))await action(`family/${i}/remove`);break
 case 'acceptPartner':await action(`partners/${i}/accept`);break
 case 'removePartner':if(confirm('Révoquer définitivement le mandat ?'))await action(`partners/${i}/remove`);break
 case 'deliver':
   popup('Dépôt partenaire · mandat '+i,form('deliver:'+i,'<label>Référence unique<input name="ref" required></label><label>Pièce<input type="file" name="file" accept=".pdf,.jpg,.jpeg,.png" required></label>','Transmettre'));break
 case 'pay':
   if(confirm(`Ouvrir CinetPay pour ${state.country.plans[i][0]} ${state.country.currency} ?`))location.assign((await api('checkout',{plan:i})).url)
   break
 case 'checkPay':{
   const result=await api('orders/'+i,{})
   await refresh();notice(result==='paid'?'Paiement confirmé':'Confirmation en attente');break
 }
 case 'role':case 'assign':
   popup('Compte n° '+i,form(`manage:${i}`,a==='assign'?`<input type="hidden" name="action" value="plan"><p>Cette attribution remplace immédiatement l’offre en cours. Les formules payantes sont accordées pour 30 jours.</p><label>Offre<select name="plan">${options(['Gratuit',...Object.keys(state.country.plans)])}</select></label>${otpField()}`:
     `<input type="hidden" name="action" value="partner"><input type="hidden" name="enabled" value="${arg}"><p>${arg==='1'?'Confirmez le mandat de cet organisme avant de l’habiliter.':'Retirer ce partenaire supprimera ses autorisations de dépôt.'}</p>${otpField()}`,'Confirmer'));break
 case 'jin':{
   if(!confirm('Transmettre ce PDF au serveur JIN configuré pour proposer des références, dates et montants ?'))break
   const fields=await api('jin/'+i,{consent:true})
   const proposal=fields.Commande||fields.Devis||d.name
   popup('Lecture JIN · à vérifier',cards(Object.entries(fields),([label,value])=>labeled(label,value))+
   form('renameJin:'+i,`<p>Comparez les valeurs au PDF. Seul le nom validé sera enregistré.</p><label>Nom du document<input name="name" maxlength="120" value="${esc(proposal)}" required></label>`,'Valider le nom'));break
 }
 default:return false
 }
 return true
}
async function launchSubmit(a,i,data){
 switch(a){
 case 'invite':await api('family',data);break
 case 'grant':await api(`family/${i}/grant`,{doc:Number(data.doc)});break
 case 'mandate':await api('partners',{partner:Number(data.partner),cat:data.cat,consent:data.consent==='on'});break
 case 'deliver':
   await api(`partners/${i}/deposit`,data.file,false,{'X-Reference':encodeURIComponent(data.ref),'X-Filename':encodeURIComponent(data.file.name.replace(/\.[^.]+$/,''))});break
 case 'manage':await api('admin/'+i,{...data,enabled:data.enabled==='1'});break
 case 'renameJin':{
   const doc=state.docs.find(d=>d.id===Number(i))
   await api('doc/'+i+'/edit',{name:data.name,cat:doc.cat,source:doc.source,due:doc.due});break
 }
 default:return false
 }
 modal.close();await refresh();return true
}
