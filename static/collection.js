let mailAvailable=false
async function collectionPage(target){
 target.innerHTML+='<p id="collecting">Chargement des sources…</p>'
 try{
  const result=await api('collectors')
  if(page!=='collect'||!target.isConnected)return
  mailAvailable=result.mail
  const lines=result.sources.map(s=>`<section class="panel box">
    <div class="bar"><h2>${esc(s.label)}</h2><span class="chip">${s.enabled?'Active':'Suspendue'}</span></div>
    <p>${s.kind==='email'?'Pièces jointes':'API partenaire'} · ${esc(s.cat)} · ${s.count} import(s)</p>
    <small>${s.last_at?esc(s.status)+' · '+stamp(s.last_at):'En attente du premier dépôt'}</small>
    <div class="actions">
    ${btn((s.enabled?'pause:':'resume:')+s.id,s.enabled?'Suspendre':'Reprendre','outline')}
    ${btn('renew:'+s.id,'Renouveler l’accès','outline')}
    ${btn('disconnect:'+s.id,'Révoquer','danger')}</div></section>`).join('')
  target.querySelector('#collecting')?.remove()
  target.insertAdjacentHTML('beforeend',`<section class="panel box">
   <div class="tag">Réception automatique</div><h2>Un dossier par source</h2>
   <p>Créez un accès de dépôt pour chaque émetteur de confiance. Les PDF et images sont classés dès réception. Un accès de dépôt ne permet pas de lire votre coffre.</p>
   ${state.market==='CI'?'<p>En Côte d’Ivoire, vous pouvez par exemple classer les quittances d’eau et d’électricité dans Factures, et les reçus de frais scolaires dans Scolarité. Les organismes ne sont pas connectés par défaut.</p>':''}
   <p>${mailAvailable?'Pour les factures par e-mail, configurez le transfert des pièces jointes vers l’adresse générée.':'Le relais e-mail est désactivé sur cette instance. Les dépôts par API restent disponibles.'}</p>
   ${btn('newsource','Ajouter une source','primary','plus')}${btn('syncsources','Actualiser')}
   </section>${lines||panel(empty('Aucune source active.'))}`)
 }catch(e){if(page==='collect')notice(e.message)}
}
function showCredential(value){
 const email=value.includes('@')
 popup(email?'Adresse de collecte':'Clé de dépôt',`<p>Copiez ${email?'cette adresse de transfert':'cette clé pour le partenaire'} avant de fermer. Toute personne qui la détient peut déposer des documents dans ce dossier.</p>
 <input id="link" aria-label="Accès de dépôt" readonly value="${esc(value)}">${btn('copy','Copier','primary')}
 ${email?'<p>Seules les pièces jointes sont traitées. Vérifiez la provenance des documents.</p>':`<p>Le partenaire doit prendre en charge l’API Docusave.</p><code>POST ${esc(location.origin)}/api/deposit</code>`}`)
}
async function sourceAction(a,i){
 if(a==='syncsources'){await refresh();return true}
 if(a==='newsource'){
  popup('Nouvelle source',form('addsource',`<label>Nom de la source<input name="label" required maxlength="100" placeholder="Ex. Facture d’électricité"></label>
   <label>Mode de réception<select name="kind">${mailAvailable?'<option value="email">Pièces jointes par e-mail</option>':''}<option value="api">Dépôt par API partenaire</option></select></label>
   <label>Classer dans<select name="cat">${options(state.categories,state.market==='CI'?'Factures':'Personnel')}</select></label>
   <label class="accept"><input type="checkbox" required name="consent">J’autorise la collecte des fichiers transmis par cette source jusqu’à révocation.</label>`,'Activer la collecte'))
  return true
 }
 const mode={pause:'toggle',resume:'toggle',renew:'rotate',disconnect:'remove'}[a]
 if(!mode)return false
 if(a==='renew'&&!confirm('Invalider immédiatement l’accès précédent ?'))return true
 if(a==='disconnect'&&!confirm('Arrêter cette collecte ? Les fichiers reçus seront conservés.'))return true
 const result=await api(`collectors/${i}/${mode}`,{enabled:a==='resume'})
 if(result.value)showCredential(result.value)
 render()
 return true
}
