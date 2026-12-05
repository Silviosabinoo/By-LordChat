import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = "https://extmszqyxywswwbzqdai.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_FfMBabh6ho6OZFA60gcJTQ_JUVk2TK8";

const $ = id => document.getElementById(id);
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
let currentUser = null, currentRoom = null, rooms = [];
let pendingGroupMembers = [];
let messageChannel = null, roomChannel = null;
let currentCall = null, localStream = null, callChannel = null, screenStream = null;
let peerConnections = new Map(), remoteTiles = new Map(), seenSignals = new Set();
let isRegister = false, isLeavingCall = false;
const rtcConfig = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

function show(id){ $(id)?.classList.remove("hidden"); }
function hide(id){ $(id)?.classList.add("hidden"); }
function notify(message){
  const el=$("app-notice"); if(!el)return;
  el.textContent=message; el.classList.add("show");
  setTimeout(()=>el.classList.remove("show"),4000);
}
function initials(value="B"){return String(value).trim().slice(0,1).toUpperCase()||"B";}
function setAvatarElement(element,url,name="B"){
  if(!element)return;
  element.innerHTML="";
  if(url){
    const img=document.createElement("img");
    img.src=url;img.alt="Foto de perfil";img.className="avatar-photo";
    element.appendChild(img);
  }else element.textContent=initials(name);
}
function safeText(value=""){return String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function setAuthMode(register){
  isRegister=register;
  $("tab-login").classList.toggle("active",!register);
  $("tab-register").classList.toggle("active",register);
  $("name-wrap").classList.toggle("hidden",!register);
  $("auth-submit").textContent=register?"Criar conta":"Entrar";
  $("password").autocomplete=register?"new-password":"current-password";
  $("auth-message").textContent="";
}
function showAuth(){show("auth-screen");hide("app-screen");hide("config-screen");}
function showApp(){hide("auth-screen");hide("config-screen");show("app-screen");}

$("tab-login").onclick=()=>setAuthMode(false);
$("tab-register").onclick=()=>setAuthMode(true);

$("auth-form").addEventListener("submit",async e=>{
  e.preventDefault();
  $("auth-submit").disabled=true; $("auth-message").textContent="Aguarde...";
  const email=$("email").value.trim().toLowerCase(), password=$("password").value;
  let result;
  if(isRegister){
    const display_name=$("display-name").value.trim();
    if(!display_name){$("auth-message").textContent="Informe seu nome.";$("auth-submit").disabled=false;return;}
    result=await supabase.auth.signUp({email,password,options:{data:{display_name}}});
  }else result=await supabase.auth.signInWithPassword({email,password});
  $("auth-submit").disabled=false;
  if(result.error){$("auth-message").textContent=result.error.message;return;}
  if(isRegister&&!result.data.session){$("auth-message").textContent="Conta criada! Confirme seu e-mail e depois entre.";return;}
  $("auth-message").textContent="Conectando...";
});

async function start(){
  const {data:{session},error}=await supabase.auth.getSession();
  if(error){showAuth();$("auth-message").textContent=error.message;return;}
  if(session){currentUser=session.user;await enterApp();}else showAuth();
  supabase.auth.onAuthStateChange(async(_event,session)=>{
    if(session){currentUser=session.user;await enterApp();}
    else{await cleanupChannels();await leaveCall(true);currentUser=null;currentRoom=null;showAuth();}
  });
}
async function enterApp(){
  showApp();
  subscribePresence();
  const {data:profile}=await supabase.from("profiles").select("display_name,email,avatar_url").eq("id",currentUser.id).maybeSingle();
  const name=profile?.display_name||currentUser.user_metadata?.display_name||currentUser.email?.split("@")[0]||"Usuário";
  $("user-name").textContent=name;$("user-email").textContent=currentUser.email||"";setAvatarElement($("user-avatar"),profile?.avatar_url,name);
  await loadRooms();subscribeRooms();
}
async function loadPhoneSettings(){
  const phoneInput = $("phone-number");
  const codeInput = $("phone-code");
  const codeArea = $("phone-code-area");
  const status = $("phone-status");
  const requestButton = $("phone-request-code");
  const verifyButton = $("phone-verify-code");

  if(!phoneInput || !codeInput || !codeArea || !status ||
     !requestButton || !verifyButton) return;

  requestButton.onclick = async () => {
    const phone = phoneInput.value.trim();

    if(!/^\+[1-9][0-9]{7,14}$/.test(phone)){
      status.textContent = "Informe o telefone com código do país. Exemplo: +5531999999999";
      return;
    }

    status.textContent = "Gerando código...";

    const {data, error} = await supabase.rpc(
      "request_phone_test_code",
      {p_phone: phone}
    );

    if(error){
      status.textContent = "Erro: " + error.message;
      return;
    }

    codeArea.hidden = false;
    codeInput.value = "";
    status.textContent = "Código de teste: " + data +
      " — válido por 10 minutos. Nenhum SMS foi enviado.";
  };

  verifyButton.onclick = async () => {
    const phone = phoneInput.value.trim();
    const code = codeInput.value.trim();

    if(!/^\+[1-9][0-9]{7,14}$/.test(phone)){
      status.textContent = "Informe um telefone válido.";
      return;
    }

    if(!/^[0-9]{6}$/.test(code)){
      status.textContent = "Digite os 6 números do código.";
      return;
    }

    status.textContent = "Verificando código...";

    const {data, error} = await supabase.rpc(
      "verify_phone_test_code",
      {
        p_phone: phone,
        p_code: code
      }
    );

    if(error){
      status.textContent = "Erro: " + error.message;
      return;
    }

    if(data === true){
      status.textContent = "Código validado no modo de teste. Isso ainda não comprova a posse do telefone por SMS.";
    }else{
      status.textContent = "Código incorreto, expirado ou com limite de tentativas atingido.";
    }
  };
}
/* PERFIL: foto da galeria ou câmera */
async function saveProfilePhoto(file){
  if(!file || !currentUser) return;
  if(!file.type.startsWith("image/")){notify("Escolha uma imagem.");return;}
  if(file.size>5*1024*1024){notify("A foto deve ter no máximo 5 MB.");return;}
  const ext=(file.name.split(".").pop()||"jpg").replace(/[^a-z0-9]/gi,"").toLowerCase()||"jpg";
  const path=`${currentUser.id}/${Date.now()}.${ext}`;
  notify("Atualizando foto de perfil...");
  const {error:uploadError}=await supabase.storage.from("profile-photos")
    .upload(path,file,{upsert:true,contentType:file.type});
  if(uploadError){notify("Não foi possível enviar a foto: "+uploadError.message);return;}
  const {data}=supabase.storage.from("profile-photos").getPublicUrl(path);
  const avatarUrl=data.publicUrl+"?v="+Date.now();
  const {error}=await supabase.from("profiles").update({avatar_url:avatarUrl}).eq("id",currentUser.id);
  if(error){notify("Foto enviada, mas não foi possível salvar no perfil: "+error.message);return;}
  setAvatarElement($("user-avatar"),avatarUrl,$("user-name").textContent);
  notify("Foto de perfil atualizada!");
}
$("profile-photo-button").onclick=()=>$("profile-photo-input").click();
$("profile-camera-button").onclick=()=>$("profile-camera-input").click();
$("profile-photo-input").addEventListener("change",e=>{saveProfilePhoto(e.target.files[0]);e.target.value="";});
$("profile-camera-input").addEventListener("change",e=>{saveProfilePhoto(e.target.files[0]);e.target.value="";});

/* NOTIFICAÇÕES DO NAVEGADOR */
$("notification-button").onclick=async()=>{
  if(!("Notification" in window)){notify("Este navegador não oferece notificações.");return;}
  const permission=await Notification.requestPermission();
  notify(permission==="granted"?"Notificações ativadas!": "Permissão de notificação não concedida.");
};

/* PRESENÇA E ÚLTIMO ACESSO */
let presenceChannel=null;
async function updateLastSeen(isOnline){
  if(!currentUser)return;
  await supabase.from("profiles").update({
    is_online:isOnline,
    last_seen:new Date().toISOString()
  }).eq("id",currentUser.id);
}
async function updateRoomPresence(){
  if(!currentRoom || !presenceChannel)return;
  const state=presenceChannel.presenceState();
  const onlineIds=Object.keys(state);
  const {data:members}=await supabase.from("room_members")
    .select("user_id").eq("room_id",currentRoom.id);
  const onlineCount=(members||[]).filter(member=>onlineIds.includes(member.user_id)).length;
  $("room-subtitle").textContent=`Grupo · ${onlineCount} online`;
}
function subscribePresence(){
  if(presenceChannel)supabase.removeChannel(presenceChannel);
  presenceChannel=supabase.channel("bylordchat-online",{config:{presence:{key:currentUser.id}}});
  presenceChannel.on("presence",{event:"sync"},()=>updateRoomPresence())
    .subscribe(async status=>{
      if(status==="SUBSCRIBED"){
        await presenceChannel.track({user_id:currentUser.id,online_at:new Date().toISOString()});
        await updateLastSeen(true);
        updateRoomPresence();
      }
    });
}
document.addEventListener("visibilitychange",()=>{
  if(!currentUser)return;
  if(!document.hidden)updateLastSeen(true);
});
window.addEventListener("pagehide",()=>{if(currentUser)updateLastSeen(false);});

$("logout").onclick=()=>supabase.auth.signOut();

async function loadRooms(){
  const {data,error}=await supabase.from("room_members").select("room_id,role,rooms(id,name,created_at,created_by)").eq("user_id",currentUser.id);
  if(error){notify("Não foi possível carregar grupos: "+error.message);return;}
  rooms=(data||[]).map(x=>x.rooms?({...x.rooms,my_role:x.role,is_creator:x.rooms.created_by===currentUser.id}):null).filter(Boolean).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
  renderRooms();
  if(currentRoom&&!rooms.some(r=>r.id===currentRoom.id)){currentRoom=null;showWelcome();}
  if(!currentRoom&&rooms.length)await selectRoom(rooms[0].id);
}
function renderRooms(){
  const list=$("room-list");list.innerHTML="";
  if(!rooms.length){list.innerHTML='<div class="empty-small">Você ainda não participa de grupos.<br>Crie um para começar.</div>';return;}
  rooms.forEach(room=>{
    const b=document.createElement("button");b.className="room-item"+(currentRoom?.id===room.id?" active":"");
    b.innerHTML=`<span class="avatar">${safeText(initials(room.name))}</span><span>${safeText(room.name)}</span>`;
    b.onclick=()=>selectRoom(room.id);list.appendChild(b);
  });
}
function showWelcome(){
  show("welcome-panel");hide("messages");hide("composer");hide("add-member");hide("start-call");hide("group-options");
  $("room-title").textContent="Bem-vindo";$("room-subtitle").textContent="Selecione uma conversa para começar";$("room-avatar").textContent="#";renderRooms();
}
async function selectRoom(id){
  const room=rooms.find(r=>r.id===id);if(!room)return;
  if(currentCall)await leaveCall(true);
  currentRoom=room;renderRooms();hide("welcome-panel");show("messages");show("composer");show("add-member");show("start-call");show("group-options");
  $("room-title").textContent=room.name;$("room-subtitle").textContent="Grupo";$("room-avatar").textContent=initials(room.name);
  updateRoomPresence();
  $("app-screen").classList.add("mobile-chat");
  await loadMessages();subscribeMessages();
}
async function cleanupChannels(){
  if(messageChannel)await supabase.removeChannel(messageChannel);
  if(roomChannel)await supabase.removeChannel(roomChannel);
  messageChannel=null;roomChannel=null;
}
function subscribeRooms(){
  if(roomChannel)supabase.removeChannel(roomChannel);
  roomChannel=supabase.channel("room-members-"+currentUser.id)
    .on("postgres_changes",{event:"*",schema:"public",table:"room_members",filter:`user_id=eq.${currentUser.id}`},()=>loadRooms()).subscribe();
}
function subscribeMessages(){
  if(messageChannel)supabase.removeChannel(messageChannel);
  messageChannel=supabase.channel("messages-"+currentRoom.id)
    .on("postgres_changes",{event:"INSERT",schema:"public",table:"messages",filter:`room_id=eq.${currentRoom.id}`},payload=>appendMessage(payload.new))
    .on("postgres_changes",{event:"UPDATE",schema:"public",table:"messages",filter:`room_id=eq.${currentRoom.id}`},payload=>appendMessage(payload.new))
    .on("postgres_changes",{event:"DELETE",schema:"public",table:"messages",filter:`room_id=eq.${currentRoom.id}`},payload=>{
      const id=payload.old?.id;
      if(id){const node=$("messages").querySelector(`[data-message-id="${CSS.escape(id)}"]`);node?.remove();}
    }).subscribe();
}
async function loadMessages(){
  const box=$("messages");box.innerHTML='<div class="empty-small">Carregando mensagens...</div>';
  const {data,error}=await supabase.from("messages").select("*").eq("room_id",currentRoom.id).order("created_at",{ascending:true}).limit(200);
  if(error){box.innerHTML="";notify("Erro ao carregar mensagens: "+error.message);return;}
  box.innerHTML="";for(const msg of data||[])await appendMessage(msg);box.scrollTop=box.scrollHeight;
}

function formatAudioTime(seconds){
  if(!Number.isFinite(seconds))return "0:00";
  const minutes=Math.floor(seconds/60);
  const secs=Math.floor(seconds%60).toString().padStart(2,"0");
  return `${minutes}:${secs}`;
}
function createAudioPlayer(url){
  const wrap=document.createElement("div");
  wrap.className="audio-message-player";
  const button=document.createElement("button");
  button.type="button";button.className="audio-play-button";
  button.textContent="▶";button.setAttribute("aria-label","Reproduzir áudio");
  const progress=document.createElement("input");
  progress.type="range";progress.min="0";progress.max="100";progress.value="0";
  progress.className="audio-progress";progress.setAttribute("aria-label","Progresso do áudio");
  const time=document.createElement("span");
  time.className="audio-time";time.textContent="0:00 / 0:00";
  const audio=document.createElement("audio");
  audio.preload="metadata";audio.src=url;
  button.addEventListener("click",async()=>{
    if(audio.paused){
      try{await audio.play();}catch(error){notify("Não foi possível reproduzir este áudio.");}
    }else audio.pause();
  });
  audio.addEventListener("play",()=>{button.textContent="Ⅱ";button.setAttribute("aria-label","Pausar áudio");});
  audio.addEventListener("pause",()=>{button.textContent="▶";button.setAttribute("aria-label","Reproduzir áudio");});
  audio.addEventListener("loadedmetadata",()=>{
    time.textContent=`0:00 / ${formatAudioTime(audio.duration)}`;
  });
  audio.addEventListener("timeupdate",()=>{
    progress.value=audio.duration?String((audio.currentTime/audio.duration)*100):"0";
    time.textContent=`${formatAudioTime(audio.currentTime)} / ${formatAudioTime(audio.duration)}`;
  });
  audio.addEventListener("ended",()=>{progress.value="0";audio.currentTime=0;});
  progress.addEventListener("input",()=>{
    if(Number.isFinite(audio.duration))audio.currentTime=(Number(progress.value)/100)*audio.duration;
  });
  wrap.append(button,progress,time,audio);
  return wrap;
}

async function appendMessage(msg){
  if(!currentRoom || msg.room_id !== currentRoom.id) return;
  const box = $("messages");
  if(box.querySelector(".empty-small")) box.innerHTML = "";
  const existing = box.querySelector(`[data-message-id="${CSS.escape(msg.id)}"]`);
  if(existing) existing.remove();

  const mine = msg.sender_id === currentUser.id;
  const {data:profile} = await supabase
    .from("profiles")
    .select("display_name,avatar_url,last_seen,is_online")
    .eq("id",msg.sender_id)
    .maybeSingle();

  const sender = mine ? "Você" : (profile?.display_name || "Participante");
  const date = new Date(msg.created_at).toLocaleString("pt-BR",{
    dateStyle:"short", timeStyle:"short"
  });

  const article = document.createElement("article");
  article.className = "message" + (mine ? " mine" : "");
  article.dataset.messageId = msg.id;

  const identity = document.createElement("div");
  identity.className = "message-identity";
  const avatar = document.createElement("span");
  avatar.className = "message-avatar";
  if(profile?.avatar_url){
    const img = document.createElement("img");
    img.src = profile.avatar_url;
    img.alt = "";
    avatar.appendChild(img);
  }else{
    avatar.textContent = initials(sender);
  }
  identity.appendChild(avatar);

  const meta = document.createElement("div");
  meta.className = "message-meta";
  let statusText = sender + " · " + date;
  if(!mine && profile){
    const liveState = presenceChannel?.presenceState?.() || {};
    const onlineNow = Object.prototype.hasOwnProperty.call(liveState,msg.sender_id);
    statusText += onlineNow ? " · online" :
      (profile.last_seen ? " · visto por último " + new Date(profile.last_seen).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}) : "");
  }
  meta.textContent = statusText + (msg.edited_at ? " · editada" : "");
  identity.appendChild(meta);
  article.appendChild(identity);

  if(msg.content){
    const content = document.createElement("div");
    content.className = "message-text";
    content.textContent = msg.content;
    article.appendChild(content);
  }

  if(msg.file_path){
    const {data,error} = await supabase.storage
      .from("chat-files")
      .createSignedUrl(msg.file_path,3600);

    if(error){
      console.error("Erro ao carregar arquivo:",error);
      const unavailable = document.createElement("div");
      unavailable.className = "file-link";
      unavailable.textContent = "Não foi possível carregar este arquivo.";
      article.appendChild(unavailable);
    }else if(data?.signedUrl){
      const type = msg.file_type || "";
      if(type.startsWith("audio/")){
        article.appendChild(createAudioPlayer(data.signedUrl));
      }else if(type.startsWith("image/")){
        const link = document.createElement("a");
        link.href = data.signedUrl;
        link.target = "_blank";
        link.rel = "noopener";
        link.className = "media-preview-link";
        const image = document.createElement("img");
        image.className = "chat-image";
        image.src = data.signedUrl;
        image.alt = msg.file_name || "Imagem compartilhada";
        image.loading = "lazy";
        link.appendChild(image);
        article.appendChild(link);
      }else if(type.startsWith("video/")){
        const video = document.createElement("video");
        video.className = "chat-video";
        video.controls = true;
        video.playsInline = true;
        video.preload = "metadata";
        video.src = data.signedUrl;
        article.appendChild(video);
      }else{
        const link = document.createElement("a");
        link.className = "file-link";
        link.href = data.signedUrl;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "📎 " + (msg.file_name || "Baixar arquivo");
        article.appendChild(link);
      }
    }
  }

  if(mine){
    const actions = document.createElement("div");
    actions.className = "message-actions";
    if(msg.content){
      const edit = document.createElement("button");
      edit.type = "button";
      edit.textContent = "Editar";
      edit.onclick = async () => {
        const updated = prompt("Edite sua mensagem:",msg.content);
        if(updated === null) return;
        const content = updated.trim();
        if(!content){notify("A mensagem não pode ficar vazia.");return;}
        const {error} = await supabase.from("messages")
          .update({content,edited_at:new Date().toISOString()})
          .eq("id",msg.id).eq("sender_id",currentUser.id);
        if(error) notify("Não foi possível editar: "+error.message);
      };
      actions.appendChild(edit);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Apagar";
    remove.onclick = async () => {
      if(!confirm("Apagar esta mensagem?")) return;
      const {error} = await supabase.from("messages")
        .delete().eq("id",msg.id).eq("sender_id",currentUser.id);
      if(error) notify("Não foi possível apagar: "+error.message);
    };
    actions.appendChild(remove);
    article.appendChild(actions);
  }

  box.appendChild(article);
  box.scrollTop = box.scrollHeight;

  if(!mine && document.hidden) showMessageNotification(sender,msg.content || "Enviou um arquivo");
}

function showMessageNotification(sender,body){
  if(!("Notification" in window) || Notification.permission !== "granted") return;
  const title = "Nova mensagem · " + sender;
  const options = {body:body || "Nova mensagem",icon:"./Designer.png",badge:"./Designer.png",tag:"bylordchat-message"};
  if(navigator.serviceWorker?.getRegistration){
    navigator.serviceWorker.getRegistration().then(reg=>reg?.showNotification(title,options));
  }else{
    new Notification(title,options);
  }
}

$("composer").addEventListener("submit",async e=>{
  e.preventDefault();if(!currentRoom)return;
  const content=$("message-input").value.trim();if(!content)return;
  $("send-message").disabled=true;
  const {error}=await supabase.from("messages").insert({room_id:currentRoom.id,sender_id:currentUser.id,content});
  $("send-message").disabled=false;
  if(error){notify("Não foi possível enviar: "+error.message);return;}
  $("message-input").value="";
});

$("attach-file").onclick=()=>$("file-input").click();

/* ENVIO DE ARQUIVOS */
$("file-input").addEventListener("change",async()=>{
  const file=$("file-input").files[0];

  if(!file||!currentRoom)return;

  if(file.size>25*1024*1024){
    notify("O limite por arquivo é 25 MB.");
    $("file-input").value="";
    return;
  }

  notify("Enviando arquivo...");

  const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,"_");
  const path=`${currentRoom.id}/${currentUser.id}/${Date.now()}_${safeName}`;

  const {error:uploadError}=await supabase.storage
    .from("chat-files")
    .upload(path,file,{
      upsert:false,
      contentType:file.type||"application/octet-stream"
    });

  if(uploadError){
    notify("Falha no envio: "+uploadError.message);
    $("file-input").value="";
    return;
  }

  const {error}=await supabase.from("messages").insert({
    room_id:currentRoom.id,
    sender_id:currentUser.id,
    content:"",
    file_path:path,
    file_name:file.name,
    file_type:file.type
  });

  if(error){
    notify("Arquivo enviado, mas não foi possível publicar: "+error.message);
  }else{
    notify("Arquivo enviado!");
  }

  $("file-input").value="";
});

/* GRAVAÇÃO E ENVIO DE ÁUDIO */
let audioRecorder=null;
let audioChunks=[];
let audioStream=null;

$("record-audio").onclick=async()=>{
  const button=$("record-audio");

  if(audioRecorder&&audioRecorder.state==="recording"){
    button.disabled=true;
    audioRecorder.stop();
    return;
  }

  if(!currentRoom){
    notify("Selecione uma conversa primeiro.");
    return;
  }

  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){
    notify("Seu navegador não oferece suporte à gravação de áudio.");
    return;
  }

  try{
    const roomId=currentRoom.id;

    audioStream=await navigator.mediaDevices.getUserMedia({
      audio:true
    });

    audioChunks=[];

    let options={};

    const formats=[
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus",
      "audio/mp4"
    ];

    for(const format of formats){
      if(MediaRecorder.isTypeSupported(format)){
        options.mimeType=format;
        break;
      }
    }

    const recorder=new MediaRecorder(audioStream,options);
    audioRecorder=recorder;

    recorder.ondataavailable=event=>{
      if(event.data&&event.data.size>0){
        audioChunks.push(event.data);
      }
    };

    recorder.onstop=async()=>{
      try{
        const mimeType=recorder.mimeType||"audio/webm";
        const blob=new Blob(audioChunks,{type:mimeType});

        if(!blob.size){
          notify("Nenhum áudio foi gravado.");
          return;
        }

        if(blob.size>25*1024*1024){
          notify("O áudio ultrapassou o limite de 25 MB.");
          return;
        }

        const extension=mimeType.includes("ogg")?"ogg":
          mimeType.includes("mp4")?"m4a":"webm";

        const fileName="audio_"+Date.now()+"."+extension;
        const path=`${roomId}/${currentUser.id}/${Date.now()}_${fileName}`;

        notify("Enviando áudio...");

        const {error:uploadError}=await supabase.storage
          .from("chat-files")
          .upload(path,blob,{
            upsert:false,
            contentType:mimeType
          });

        if(uploadError){
          notify("Erro ao enviar áudio: "+uploadError.message);
          return;
        }

        const {error}=await supabase.from("messages").insert({
          room_id:roomId,
          sender_id:currentUser.id,
          content:"",
          file_path:path,
          file_name:fileName,
          file_type:mimeType
        });

        if(error){
          notify("Áudio enviado, mas não foi possível publicar: "+error.message);
          return;
        }

        notify("Áudio enviado com sucesso!");

      }catch(error){
        console.error(error);
        notify("Não foi possível enviar o áudio.");
      }finally{
        audioStream?.getTracks().forEach(track=>track.stop());
        audioStream=null;
        audioRecorder=null;
        audioChunks=[];
        button.disabled=false;
        button.textContent="🎙️";
        button.title="Gravar áudio";
      }
    };

    recorder.onerror=()=>{
      notify("Erro durante a gravação.");
      audioStream?.getTracks().forEach(track=>track.stop());
      audioStream=null;
      audioRecorder=null;
      audioChunks=[];
      button.disabled=false;
      button.textContent="🎙️";
      button.title="Gravar áudio";
    };

    recorder.start();

    button.textContent="⏹️";
    button.title="Parar gravação";

    notify("Gravando áudio. Clique novamente para enviar.");

  }catch(error){
    console.error(error);

    notify("Não foi possível acessar o microfone. Verifique a permissão do navegador.");

    audioStream?.getTracks().forEach(track=>track.stop());
    audioStream=null;
    audioRecorder=null;
    audioChunks=[];

    button.disabled=false;
    button.textContent="🎙️";
    button.title="Gravar áudio";
  }
};

$("new-group").onclick=$("welcome-create").onclick=()=>{
  $("group-name").value="";pendingGroupMembers=[];
  $("new-group-person-name").value="";$("new-group-search-results").innerHTML="";
  renderPendingGroupMembers();$("group-dialog").showModal();
};
$("cancel-group").onclick=()=>$("group-dialog").close();
$("group-form").addEventListener("submit",async e=>{
  e.preventDefault();const name=$("group-name").value.trim();if(!name)return;
  const {data:room,error}=await supabase.from("rooms").insert({name,created_by:currentUser.id}).select().single();
  if(error){notify("Erro ao criar grupo: "+error.message);return;}
  const {error:memberError}=await supabase.from("room_members").insert({room_id:room.id,user_id:currentUser.id,role:"admin"});
  if(memberError){notify("Grupo criado, mas houve erro ao adicionar você: "+memberError.message);return;}
  for(const personId of pendingGroupMembers){
    const addError=await addMemberById(room.id,personId);
    if(addError)notify("Grupo criado, mas um participante não pôde ser adicionado: "+addError);
  }
  pendingGroupMembers=[];
  $("group-dialog").close();currentRoom=null;await loadRooms();await selectRoom(room.id);notify("Grupo criado!");
});
function renderPendingGroupMembers(){
  const host=$("new-group-selected");
  if(!pendingGroupMembers.length){host.textContent="Nenhum participante selecionado.";return;}
  host.textContent=pendingGroupMembers.length+" participante(s) selecionado(s).";
}
async function searchPeopleForNewGroup(){
  const query=$("new-group-person-name").value.trim(),host=$("new-group-search-results");
  if(!query){host.innerHTML='<div class="empty-small">Digite um nome para pesquisar.</div>';return;}
  host.innerHTML='<div class="empty-small">Pesquisando...</div>';
  const {data,error}=await supabase.rpc("search_bylord_users",{p_query:query});
  if(error){host.innerHTML='<div class="empty-small">Não foi possível pesquisar: '+safeText(error.message)+'</div>';return;}
  const matches=(data||[]).filter(person=>(person.display_name||"").toLocaleLowerCase("pt-BR").includes(query.toLocaleLowerCase("pt-BR")));
  host.innerHTML="";
  if(!matches.length){host.innerHTML='<div class="empty-small">Nenhuma pessoa encontrada com esse nome.</div>';return;}
  matches.forEach(person=>{
    const row=document.createElement("div");row.className="contact-row";
    const avatar=document.createElement("div");avatar.className="avatar";setAvatarElement(avatar,person.avatar_url,person.display_name||"?");
    const info=document.createElement("div");info.className="contact-info";const name=document.createElement("strong");name.textContent=person.display_name||"Usuário";info.append(name);row.append(avatar,info);
    const add=document.createElement("button");add.type="button";add.textContent=pendingGroupMembers.includes(person.id)?"Selecionado":"Adicionar";add.disabled=pendingGroupMembers.includes(person.id);
    add.onclick=()=>{pendingGroupMembers.push(person.id);add.textContent="Selecionado";add.disabled=true;renderPendingGroupMembers();};
    row.append(add);host.append(row);
  });
}
$("search-new-group-person").onclick=searchPeopleForNewGroup;
$("new-group-person-name").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();searchPeopleForNewGroup();}});

async function addMemberById(roomId,userId){
  const {error}=await supabase.from("room_members").insert({room_id:roomId,user_id:userId,role:"member"});
  if(error&&error.code!=="23505")return error.message;
  return null;
}
async function searchGroupPeople(){
  const query=$("member-name").value.trim(),host=$("member-search-results");
  if(!query){host.innerHTML='<div class="empty-small">Digite o nome para pesquisar.</div>';return;}
  host.innerHTML='<div class="empty-small">Pesquisando...</div>';
  const {data,error}=await supabase.rpc("search_bylord_users",{p_query:query});
  if(error){host.innerHTML='<div class="empty-small">Não foi possível pesquisar: '+safeText(error.message)+'</div>';return;}
  host.innerHTML="";
  const matches=(data||[]).filter(person=>(person.display_name||"").toLocaleLowerCase("pt-BR").includes(query.toLocaleLowerCase("pt-BR")));
  if(!matches.length){host.innerHTML='<div class="empty-small">Nenhuma pessoa encontrada com esse nome.</div>';return;}
  matches.forEach(person=>{
    const row=document.createElement("div");row.className="contact-row";
    const avatar=document.createElement("div");avatar.className="avatar";setAvatarElement(avatar,person.avatar_url,person.display_name||"?");
    const info=document.createElement("div");info.className="contact-info";
    const name=document.createElement("strong");name.textContent=person.display_name||"Usuário";
    info.append(name);row.append(avatar,info);
    const add=document.createElement("button");add.type="button";add.textContent="Adicionar";
    add.onclick=async()=>{add.disabled=true;const message=await addMemberById(currentRoom.id,person.id);if(message){notify("Não foi possível adicionar: "+message);add.disabled=false;}else{add.textContent="Adicionado";notify((person.display_name||"Participante")+" adicionado ao grupo.");}};
    row.append(add);host.append(row);
  });
}
$("add-member").onclick=()=>{$("member-name").value="";$("member-search-results").innerHTML="";$("member-dialog").showModal();};
$("cancel-member").onclick=()=>$("member-dialog").close();
$("close-member-search").onclick=()=>$("member-dialog").close();
$("member-form").addEventListener("submit",async e=>{e.preventDefault();await searchGroupPeople();});
$("member-name").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();searchGroupPeople();}});


// Opções do grupo: participantes podem sair; somente quem criou pode excluir.
$("group-options").onclick=()=>{
  if(!currentRoom)return;
  $("group-options-title").textContent="Opções: "+currentRoom.name;
  $("leave-room").classList.toggle("hidden",currentRoom.is_creator);
  $("delete-room").classList.toggle("hidden",!currentRoom.is_creator);
  $("group-options-dialog").showModal();
};
$("cancel-group-options").onclick=()=>$("group-options-dialog").close();
$("leave-room").onclick=async()=>{
  if(!currentRoom||currentRoom.is_creator)return;
  const roomId=currentRoom.id;
  if(!confirm("Tem certeza de que deseja sair deste grupo? Você deixará de ver as mensagens e arquivos do grupo."))return;
  $("leave-room").disabled=true;
  const {error}=await supabase.from("room_members").delete().eq("room_id",roomId).eq("user_id",currentUser.id);
  $("leave-room").disabled=false;
  if(error){notify("Não foi possível sair do grupo: "+error.message);return;}
  $("group-options-dialog").close();
  if(messageChannel){await supabase.removeChannel(messageChannel);messageChannel=null;}
  currentRoom=null;await loadRooms();
  if(!currentRoom)showWelcome();
  notify("Você saiu do grupo.");
};
$("delete-room").onclick=async()=>{
  if(!currentRoom||!currentRoom.is_creator)return;
  const roomId=currentRoom.id;
  if(!confirm("Excluir este grupo permanentemente? As mensagens e os registros relacionados também serão apagados. Esta ação não pode ser desfeita."))return;
  $("delete-room").disabled=true;
  const {data,error}=await supabase.from("rooms").delete().eq("id",roomId).eq("created_by",currentUser.id).select("id").maybeSingle();
  $("delete-room").disabled=false;
  if(error){notify("Não foi possível excluir o grupo: "+error.message);return;}
  if(!data){notify("O grupo não foi excluído. Verifique se você é quem criou este grupo.");return;}
  $("group-options-dialog").close();
  if(messageChannel){await supabase.removeChannel(messageChannel);messageChannel=null;}
  currentRoom=null;await loadRooms();
  if(!currentRoom)showWelcome();
  notify("Grupo excluído.");
};
$("mobile-back").onclick=()=>$("app-screen").classList.remove("mobile-chat");

/* ===================== CHAMADAS WEBRTC ===================== */
function setCallStatus(message){$("call-status").textContent=message;}
function showCallDialog(){if(!$("call-dialog").open)$("call-dialog").showModal();}
function createVideoTile(id,label,stream,muted=false){
  let tile=remoteTiles.get(id);
  if(!tile){
    tile=document.createElement("div");tile.className="video-tile";tile.dataset.peer=id;
    const video=document.createElement("video");video.autoplay=true;video.playsInline=true;video.muted=muted;
    const caption=document.createElement("span");caption.textContent=label;
    tile.append(video,caption);$("call-videos").appendChild(tile);remoteTiles.set(id,{tile,video});
  }
  remoteTiles.get(id).video.srcObject=stream;
  return tile;
}
function removeRemoteTile(id){const item=remoteTiles.get(id);if(item)item.tile.remove();remoteTiles.delete(id);}
async function getMedia(){
  if(localStream)return true;
  try{
    localStream=await navigator.mediaDevices.getUserMedia({audio:true,video:true});
    $("local-video").srcObject=localStream;return true;
  }catch(error){
    console.error(error);setCallStatus("Não foi possível acessar câmera/microfone. Verifique as permissões do navegador.");
    try{
      localStream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
      $("local-video").srcObject=localStream;return true;
    }catch(e){notify("Permita o uso do microfone e da câmera para entrar na chamada.");return false;}
  }
}
function closePeer(peerId){
  const pc=peerConnections.get(peerId);
  if(pc){pc.onicecandidate=null;pc.ontrack=null;pc.close();}
  peerConnections.delete(peerId);removeRemoteTile(peerId);
}
function makePeer(peerId){
  if(peerConnections.has(peerId))return peerConnections.get(peerId);
  const pc=new RTCPeerConnection(rtcConfig);
  peerConnections.set(peerId,pc);
  for(const track of localStream.getTracks())pc.addTrack(track,localStream);
  pc.onicecandidate=event=>{
    if(event.candidate)sendSignal("ice",peerId,{candidate:event.candidate.toJSON()});
  };
  pc.ontrack=event=>{
    const stream=event.streams[0]||new MediaStream([event.track]);
    createVideoTile(peerId,"Participante",stream);
  };
  pc.onconnectionstatechange=()=>{
    if(["failed","closed","disconnected"].includes(pc.connectionState)){
      if(pc.connectionState!=="disconnected")closePeer(peerId);
    }
  };
  return pc;
}
async function sendSignal(type,toUser,payload){
  if(!currentCall)return;
  const {error}=await supabase.from("call_signals").insert({
    call_id:currentCall.id,sender_id:currentUser.id,signal_type:type,
    payload:{...payload,to:toUser}
  });
  if(error)console.error("Falha no sinal WebRTC:",error.message);
}
async function handleSignal(row){
  if(!currentCall||row.call_id!==currentCall.id||row.sender_id===currentUser.id||seenSignals.has(row.id))return;
  seenSignals.add(row.id);
  const payload=row.payload||{};
  if(payload.to&&payload.to!==currentUser.id)return;
  const from=row.sender_id;
  try{
    if(row.signal_type==="offer"){
      const pc=makePeer(from);
      await pc.setRemoteDescription(new RTCSessionDescription(payload.description));
      const answer=await pc.createAnswer();await pc.setLocalDescription(answer);
      await sendSignal("answer",from,{description:pc.localDescription});
    }else if(row.signal_type==="answer"){
      const pc=peerConnections.get(from);
      if(pc&&pc.signalingState==="have-local-offer")await pc.setRemoteDescription(new RTCSessionDescription(payload.description));
    }else if(row.signal_type==="ice"){
      const pc=peerConnections.get(from);
      if(pc&&payload.candidate)await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
    }else if(row.signal_type==="file"){
      const item=document.createElement("div");item.className="call-file-item";
      const link=document.createElement("a");link.href=payload.url;link.target="_blank";link.rel="noopener";link.textContent="📎 "+(payload.name||"Arquivo compartilhado");
      item.append(link);$("call-files-list").prepend(item);
    }
  }catch(error){console.error("Erro ao processar sinal:",error);}
}
async function createOfferFor(peerId){
  if(peerId===currentUser.id||peerConnections.has(peerId)||!localStream)return;
  const pc=makePeer(peerId);
  try{
    const offer=await pc.createOffer();await pc.setLocalDescription(offer);
    await sendSignal("offer",peerId,{description:pc.localDescription});
  }catch(error){console.error("Não foi possível iniciar conexão:",error);}
}
async function setupCallRealtime(){
  callChannel=supabase.channel("call-presence-"+currentCall.id,{
    config:{presence:{key:currentUser.id}}
  });
  callChannel
    .on("presence",{event:"sync"},async()=>{
      const state=callChannel.presenceState();
      const ids=Object.keys(state).filter(id=>id!==currentUser.id);
      // Para evitar ofertas duplicadas, o usuário com ID lexicograficamente menor inicia.
      for(const id of ids)if(currentUser.id.localeCompare(id)<0)await createOfferFor(id);
      setCallStatus(`Conectado à chamada · ${ids.length+1} participante(s)`);
    })
    .on("postgres_changes",{event:"INSERT",schema:"public",table:"call_signals",filter:`call_id=eq.${currentCall.id}`},payload=>handleSignal(payload.new))
    .subscribe(async status=>{
      if(status==="SUBSCRIBED"){
        await callChannel.track({user_id:currentUser.id,joined_at:new Date().toISOString()});
        const {data,error}=await supabase.from("call_signals").select("*").eq("call_id",currentCall.id).order("created_at",{ascending:true}).limit(500);
        if(!error)for(const row of data||[])await handleSignal(row);
      }
    });
}
async function joinCall(call){
  if(!currentRoom||!currentUser)return;
  if(!navigator.mediaDevices?.getUserMedia){notify("Este navegador não oferece suporte a chamadas.");return;}
  currentCall=call;seenSignals.clear();peerConnections.clear();remoteTiles.clear();
  $("call-files-list").innerHTML="";
  $("call-videos").querySelectorAll(".video-tile:not(:first-child)").forEach(el=>el.remove());
  showCallDialog();setCallStatus("Solicitando acesso à câmera e ao microfone...");
  const ok=await getMedia();if(!ok){currentCall=null;return;}
  await setupCallRealtime();
}
async function startOrJoinCall(){
  if(!currentRoom){notify("Selecione um grupo primeiro.");return;}
  $("start-call").disabled=true;
  try{
    const {data:active,error:findError}=await supabase.from("call_sessions").select("*")
      .eq("room_id",currentRoom.id).eq("status","active").order("created_at",{ascending:false}).limit(1).maybeSingle();
    if(findError)throw findError;
    if(active){await joinCall(active);return;}
    const {data:created,error}=await supabase.from("call_sessions")
      .insert({room_id:currentRoom.id,started_by:currentUser.id,status:"active"}).select().single();
    if(error)throw error;
    await joinCall(created);
  }catch(error){console.error(error);notify("Não foi possível iniciar/entrar na chamada: "+error.message);}
  finally{$("start-call").disabled=false;}
}
$("start-call").onclick=startOrJoinCall;
$("close-call").onclick=()=>leaveCall(false);
$("leave-call").onclick=()=>leaveCall(false);
$("toggle-mic").onclick=()=>{
  const track=localStream?.getAudioTracks()[0];if(!track)return;
  track.enabled=!track.enabled;$("toggle-mic").textContent=track.enabled?"🎤 Microfone":"🔇 Microfone desligado";
};
$("toggle-camera").onclick=()=>{
  const track=localStream?.getVideoTracks()[0];if(!track)return;
  track.enabled=!track.enabled;$("toggle-camera").textContent=track.enabled?"📷 Câmera":"🚫 Câmera desligada";
};
$("share-screen").onclick=async()=>{
  if(!currentCall||!localStream)return;
  if(screenStream){
    screenStream.getTracks().forEach(track=>track.stop());
    return;
  }
  if(!navigator.mediaDevices.getDisplayMedia){
    notify("Este navegador ou dispositivo não permite compartilhar tela.");
    return;
  }
  try{
    screenStream=await navigator.mediaDevices.getDisplayMedia({video:true});
    const track=screenStream.getVideoTracks()[0];
    for(const pc of peerConnections.values()){
      const sender=pc.getSenders().find(s=>s.track?.kind==="video");
      if(sender)await sender.replaceTrack(track);
    }
    $("local-video").srcObject=screenStream;
    $("share-screen").textContent="■ Parar compartilhamento";
    track.onended=async()=>{
      const camera=localStream?.getVideoTracks()[0];
      for(const pc of peerConnections.values()){
        const sender=pc.getSenders().find(s=>s.track?.kind==="video");
        if(sender&&camera)await sender.replaceTrack(camera);
      }
      $("local-video").srcObject=localStream;
      screenStream=null;
      $("share-screen").textContent="🖥️ Compartilhar tela";
      setCallStatus("Compartilhamento de tela encerrado.");
    };
    setCallStatus("Compartilhando sua tela.");
  }catch(error){
    screenStream=null;
    notify("Compartilhamento cancelado ou não permitido.");
  }
};
$("call-file-button").onclick=()=>$("call-file").click();
$("call-file").addEventListener("change",async()=>{
  const file=$("call-file").files[0];$("call-file").value="";
  if(!file||!currentCall)return;
  if(file.size>25*1024*1024){notify("O limite por arquivo é 25 MB.");return;}
  const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,"_");
  const path=`${currentRoom.id}/calls/${currentCall.id}/${currentUser.id}/${Date.now()}_${safeName}`;
  const {error}=await supabase.storage.from("chat-files").upload(path,file,{upsert:false,contentType:file.type||"application/octet-stream"});
  if(error){notify("Erro ao enviar arquivo: "+error.message);return;}
  const {data:signed,error:signedError}=await supabase.storage.from("chat-files").createSignedUrl(path,3600);
  if(signedError){notify("Arquivo enviado, mas não foi possível criar o link.");return;}
  const {error:signalError}=await supabase.from("call_signals").insert({
    call_id:currentCall.id,sender_id:currentUser.id,signal_type:"file",
    payload:{name:file.name,url:signed.signedUrl,to:null}
  });
  if(signalError)notify("Arquivo enviado, mas não foi possível avisar os participantes.");else notify("Arquivo compartilhado na chamada.");
});
async function leaveCall(silent=false){
  if(isLeavingCall)return;isLeavingCall=true;
  try{
    if(callChannel){await supabase.removeChannel(callChannel);callChannel=null;}
    for(const id of [...peerConnections.keys()])closePeer(id);
    if(screenStream){screenStream.getTracks().forEach(t=>t.stop());screenStream=null;}
    $("share-screen").textContent="🖥️ Compartilhar tela";
    if(localStream){localStream.getTracks().forEach(t=>t.stop());localStream=null;}
    $("local-video").srcObject=null;
    if(currentCall&&currentUser){
      // A chamada permanece ativa para os outros participantes; não encerramos a sessão ao sair.
    }
    currentCall=null;
    if($("call-dialog").open)$("call-dialog").close();
    $("call-files-list").innerHTML="";
    setCallStatus("Você saiu da chamada.");
    if(!silent)notify("Você saiu da chamada.");
  }finally{isLeavingCall=false;}
}
$("app-screen").addEventListener("keydown",e=>{if(e.key==="Escape"&&currentCall)leaveCall(true);});
start();

/* TEMA: controle centralizado em Configurações */
function applyTheme(theme){
  const value=theme==="light"?"light":"dark";
  document.documentElement.setAttribute("data-theme",value);
  localStorage.setItem("bylordchat-theme",value);
  const button=$("settings-theme-toggle");
  if(button)button.textContent=value==="light"?"☀️ Tema claro (alternar)":"🌙 Tema escuro (alternar)";
}
applyTheme(localStorage.getItem("bylordchat-theme")||"dark");
$("settings-theme-toggle")?.addEventListener("click",()=>{
  const current=document.documentElement.getAttribute("data-theme");
  applyTheme(current==="light"?"dark":"light");
});



/* ================= ATUALIZAÇÃO: CONFIGURAÇÕES, CONTATOS E CHAMADAS RECEBIDAS ================= */
function setSidebarTab(tab){
  const contacts=tab==="contacts";
  $("contacts-panel").classList.toggle("hidden",!contacts);
  $("groups-panel").classList.toggle("hidden",contacts);
  $("contacts-tab-button").classList.toggle("active",contacts);
  $("groups-tab-button").classList.toggle("active",!contacts);
  $("contacts-tab-button").setAttribute("aria-selected",String(contacts));
  $("groups-tab-button").setAttribute("aria-selected",String(!contacts));
}
$("contacts-tab-button")?.addEventListener("click",()=>setSidebarTab("contacts"));
$("groups-tab-button")?.addEventListener("click",()=>setSidebarTab("groups"));
setSidebarTab("groups");

const CONTACTS_RPC = { search: "search_bylord_users", list: "list_bylord_contacts", add: "request_bylord_contact", accept: "accept_bylord_contact", remove: "remove_bylord_contact" };
let incomingCall = null, incomingCallChannel = null, ringtoneContext = null, ringtoneTimer = null;
function applyTextSize(size){ const n=Math.max(12,Math.min(20,Number(size)||14)); document.documentElement.style.setProperty("--chat-font-size",n+"px"); const label=$("font-size-label"); if(label)label.textContent=n+" px"; }
applyTextSize(localStorage.getItem("bylordchat-font-size")||14);
function openSettings(){
  $("settings-display-name").value=$("user-name")?.textContent||"";
  $("font-size-control").value=localStorage.getItem("bylordchat-font-size")||14;
  applyTextSize($("font-size-control").value);
  const currentTheme=document.documentElement.getAttribute("data-theme");
  $("settings-theme-toggle").textContent=currentTheme==="light"?"☀️ Tema claro (alternar)":"🌙 Tema escuro (alternar)";
  $("settings-dialog").showModal();
}
$("open-settings")?.addEventListener("click",openSettings);
$("close-settings")?.addEventListener("click",()=>$("settings-dialog").close());
$("font-size-control")?.addEventListener("input",e=>applyTextSize(e.target.value));
$("save-settings")?.addEventListener("click",async()=>{
  const name=$("settings-display-name").value.trim();
  if(!name){notify("Informe seu nome.");return;}
  const {error}=await supabase.from("profiles").update({display_name:name}).eq("id",currentUser.id);
  if(error){notify("Não foi possível salvar o nome: "+error.message);return;}
  $("user-name").textContent=name;
  const size=$("font-size-control").value;localStorage.setItem("bylordchat-font-size",size);applyTextSize(size);
  $("settings-dialog").close();notify("Configurações salvas.");
});
async function loadContacts(){
  const host=$("contacts-list");if(!host||!currentUser)return;
  const {data,error}=await supabase.rpc(CONTACTS_RPC.list);
  if(error){host.innerHTML='<div class="empty-small">Não foi possível carregar contatos. Verifique se a atualização do banco foi aplicada.</div>';return;}
  host.innerHTML="";
  const rows=data||[];
  if(!rows.length){host.innerHTML='<div class="empty-small">Nenhum contato adicionado ainda.</div>';return;}
  rows.forEach(person=>{
    const row=document.createElement("div");row.className="contact-row";
    const avatar=document.createElement("div");avatar.className="avatar";setAvatarElement(avatar,person.avatar_url,person.display_name||person.email);
    const info=document.createElement("div");info.className="contact-info";
    const strong=document.createElement("strong");strong.textContent=person.display_name||person.email||"Usuário";
    const small=document.createElement("small");small.textContent=person.status==="accepted"?(person.is_online?"● Online":(person.email||"Contato")):(person.direction==="incoming"?"Solicitação recebida":"Solicitação enviada");
    info.append(strong,small);row.append(avatar,info);
    if(person.status==="pending"&&person.direction==="incoming"){
      const accept=document.createElement("button");accept.textContent="Aceitar";accept.onclick=async()=>{const r=await supabase.rpc(CONTACTS_RPC.accept,{p_contact_id:person.contact_id});if(r.error)notify(r.error.message);else{notify("Contato aceito!");await loadContacts();}};row.append(accept);
    }
    if(person.status==="accepted"){
      const remove=document.createElement("button");remove.textContent="Remover";remove.onclick=async()=>{if(!confirm("Remover este contato?"))return;const r=await supabase.rpc(CONTACTS_RPC.remove,{p_contact_id:person.contact_id});if(r.error)notify(r.error.message);else loadContacts();};row.append(remove);
    }
    host.append(row);
  });
}
async function searchContacts(){
  const q=$("contact-search").value.trim(),host=$("contact-search-results");if(!q){host.innerHTML='<div class="empty-small">Digite um nome ou e-mail para pesquisar.</div>';return;}
  host.innerHTML='<div class="empty-small">Pesquisando...</div>';
  const {data,error}=await supabase.rpc(CONTACTS_RPC.search,{p_query:q});
  if(error){host.innerHTML='<div class="empty-small">Pesquisa indisponível. Aplique primeiro o arquivo SQL incluído.</div>';return;}
  host.innerHTML="";
  if(!data?.length){host.innerHTML='<div class="empty-small">Nenhum usuário encontrado.</div>';return;}
  data.forEach(person=>{
    const row=document.createElement("div");row.className="contact-row";
    const avatar=document.createElement("div");avatar.className="avatar";setAvatarElement(avatar,person.avatar_url,person.display_name||person.email);
    const info=document.createElement("div");info.className="contact-info";const name=document.createElement("strong");name.textContent=person.display_name||"Usuário";const mail=document.createElement("small");mail.textContent=person.email||"";info.append(name,mail);row.append(avatar,info);
    const add=document.createElement("button");add.textContent="Adicionar";add.onclick=async()=>{add.disabled=true;const r=await supabase.rpc(CONTACTS_RPC.add,{p_contact_id:person.id});if(r.error){notify(r.error.message);add.disabled=false;}else{notify("Solicitação enviada.");add.textContent="Enviado";await loadContacts();}};row.append(add);host.append(row);
  });
}
$("contact-search-button")?.addEventListener("click",searchContacts);
$("contact-search")?.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();searchContacts();}});
const originalEnterApp=enterApp;
enterApp=async function(){await originalEnterApp();await loadContacts();subscribeIncomingCalls();};
async function showGroupMembers(){
  if(!currentRoom)return;
  $("group-members-title").textContent="Participantes · "+currentRoom.name;
  const host=$("group-members-list");host.innerHTML='<div class="empty-small">Carregando participantes...</div>';
  $("group-members-dialog").showModal();
  const {data,error}=await supabase.from("room_members").select("user_id,role,profiles(display_name,email,avatar_url,is_online,last_seen)").eq("room_id",currentRoom.id);
  if(error){host.innerHTML='<div class="empty-small">Não foi possível carregar participantes: '+safeText(error.message)+'</div>';return;}
  host.innerHTML="";
  (data||[]).forEach(m=>{const p=m.profiles||{};const row=document.createElement("div");row.className="member-row";const av=document.createElement("div");av.className="avatar";setAvatarElement(av,p.avatar_url,p.display_name||p.email);const info=document.createElement("div");info.className="contact-info";const name=document.createElement("strong");name.textContent=p.display_name||p.email||"Participante";const status=document.createElement("small");status.className="member-status";status.textContent=m.role==="admin"?"Administrador · "+(p.is_online?"Online":"Offline"):(p.is_online?"Online":"Visto por último: "+(p.last_seen?new Date(p.last_seen).toLocaleString("pt-BR"):"indisponível"));info.append(name,status);row.append(av,info);host.append(row);});
}
$("group-members")?.addEventListener("click",showGroupMembers);
const originalSelectRoom=selectRoom;
selectRoom=async function(id){await originalSelectRoom(id);if(currentRoom)show("group-members");};
function startRingtone(){
  stopRingtone();
  try{
    const AudioCtx=window.AudioContext||window.webkitAudioContext;if(!AudioCtx)return;
    ringtoneContext=new AudioCtx();ringtoneContext.resume();
    const tone=()=>{if(!ringtoneContext)return;const osc=ringtoneContext.createOscillator(),gain=ringtoneContext.createGain();osc.type="sawtooth";osc.frequency.value=880;gain.gain.setValueAtTime(0.0001,ringtoneContext.currentTime);gain.gain.exponentialRampToValueAtTime(0.48,ringtoneContext.currentTime+0.04);gain.gain.setValueAtTime(0.48,ringtoneContext.currentTime+0.32);gain.gain.exponentialRampToValueAtTime(0.0001,ringtoneContext.currentTime+0.42);osc.connect(gain);gain.connect(ringtoneContext.destination);osc.start();osc.stop(ringtoneContext.currentTime+0.44);};
    tone();ringtoneTimer=setInterval(tone,850);
  }catch(e){console.warn("Som de chamada indisponível",e);}
}
function stopRingtone(){if(ringtoneTimer){clearInterval(ringtoneTimer);ringtoneTimer=null;}if(ringtoneContext){ringtoneContext.close().catch(()=>{});ringtoneContext=null;}}
function receiveCall(row){
  if(!row||row.started_by===currentUser?.id||row.status!=="active"||incomingCall?.id===row.id||currentCall?.id===row.id)return;
  const room=rooms.find(r=>r.id===row.room_id);if(!room)return;
  incomingCall=row;$("incoming-call-text").textContent="Chamada recebida no grupo: "+room.name;
  if(!$("incoming-call-dialog").open)$("incoming-call-dialog").showModal();
  startRingtone();
  if("Notification" in window&&Notification.permission==="granted")new Notification("Chamada recebida",{body:"Chamada no grupo "+room.name});
}
function subscribeIncomingCalls(){
  if(!currentUser||incomingCallChannel)return;
  incomingCallChannel=supabase.channel("bylordchat-incoming-calls-"+currentUser.id)
    .on("postgres_changes",{event:"INSERT",schema:"public",table:"call_sessions"},payload=>receiveCall(payload.new))
    .subscribe();
  // Recupera chamadas que já estavam ativas quando o usuário abriu o aplicativo.
  (async()=>{for(const room of rooms){const {data}=await supabase.from("call_sessions").select("*").eq("room_id",room.id).eq("status","active").neq("started_by",currentUser.id).order("created_at",{ascending:false}).limit(1).maybeSingle();if(data){receiveCall(data);break;}}})();
}
$("accept-incoming-call")?.addEventListener("click",async()=>{const call=incomingCall;if(!call)return;stopRingtone();incomingCall=null;$("incoming-call-dialog").close();const room=rooms.find(r=>r.id===call.room_id);if(room)await selectRoom(room.id);await joinCall(call);});
$("reject-incoming-call")?.addEventListener("click",()=>{stopRingtone();incomingCall=null;$("incoming-call-dialog").close();});
$("incoming-call-dialog")?.addEventListener("cancel",stopRingtone);
window.addEventListener("beforeunload",stopRingtone);

const originalShowWelcome=showWelcome;
showWelcome=function(){originalShowWelcome();hide("group-members");};
