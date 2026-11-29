import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = "https://extmszqyxywswwbzqdai.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_FfMBabh6ho6OZFA60gcJTQ_JUVk2TK8";

const $ = id => document.getElementById(id);
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
let currentUser = null, currentRoom = null, rooms = [];
let messageChannel = null, roomChannel = null;
let currentCall = null, localStream = null, callChannel = null;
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
  const {data:profile}=await supabase.from("profiles").select("display_name,email").eq("id",currentUser.id).maybeSingle();
  const name=profile?.display_name||currentUser.user_metadata?.display_name||currentUser.email?.split("@")[0]||"Usuário";
  $("user-name").textContent=name;$("user-email").textContent=currentUser.email||"";$("user-avatar").textContent=initials(name);
  await loadRooms();subscribeRooms();await loadPhoneSettings();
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
  $("room-title").textContent="Bem-vindo ao ByLordChat";$("room-subtitle").textContent="Selecione uma conversa para começar";$("room-avatar").textContent="#";renderRooms();
}
async function selectRoom(id){
  const room=rooms.find(r=>r.id===id);if(!room)return;
  if(currentCall)await leaveCall(true);
  currentRoom=room;renderRooms();hide("welcome-panel");show("messages");show("composer");show("add-member");show("start-call");show("group-options");
  $("room-title").textContent=room.name;$("room-subtitle").textContent="Grupo · ByLordChat";$("room-avatar").textContent=initials(room.name);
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
    .on("postgres_changes",{event:"INSERT",schema:"public",table:"messages",filter:`room_id=eq.${currentRoom.id}`},payload=>appendMessage(payload.new)).subscribe();
}
async function loadMessages(){
  const box=$("messages");box.innerHTML='<div class="empty-small">Carregando mensagens...</div>';
  const {data,error}=await supabase.from("messages").select("*").eq("room_id",currentRoom.id).order("created_at",{ascending:true}).limit(200);
  if(error){box.innerHTML="";notify("Erro ao carregar mensagens: "+error.message);return;}
  box.innerHTML="";for(const msg of data||[])await appendMessage(msg);box.scrollTop=box.scrollHeight;
}

async function appendMessage(msg){
  if(!currentRoom || msg.room_id !== currentRoom.id) return;

  const box = $("messages");

  if(box.querySelector(".empty-small")) box.innerHTML = "";

  if(box.querySelector(`[data-message-id="${CSS.escape(msg.id)}"]`)) return;

  const mine = msg.sender_id === currentUser.id;

  const {data:profile} = await supabase
    .from("profiles")
    .select("display_name")
    .eq("id",msg.sender_id)
    .maybeSingle();

  const sender = mine ? "Você" : (profile?.display_name || "Participante");

  const date = new Date(msg.created_at).toLocaleString("pt-BR",{
    dateStyle:"short",
    timeStyle:"short"
  });

  const article = document.createElement("article");
  article.className = "message" + (mine ? " mine" : "");
  article.dataset.messageId = msg.id;

  const meta = document.createElement("div");
  meta.className = "message-meta";
  meta.textContent = sender + " · " + date;
  article.appendChild(meta);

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

    if(!error && data?.signedUrl){

   
if(msg.file_path){
  const {data,error} = await supabase.storage
    .from("chat-files")
    .createSignedUrl(msg.file_path,3600);

  if(error){
    console.error("Erro ao carregar arquivo:",error);
  }else if(data?.signedUrl){

    if(msg.file_type && msg.file_type.startsWith("audio/")){
      const audio = document.createElement("audio");
      audio.className = "audio-player";
      audio.controls = true;
      audio.preload = "metadata";
      audio.src = data.signedUrl;
      audio.style.display = "block";
      audio.style.width = "260px";
      article.appendChild(audio);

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


  box.appendChild(article);
  box.scrollTop = box.scrollHeight;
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

$("new-group").onclick=$("welcome-create").onclick=()=>{$("group-name").value="";$("group-emails").value="";$("group-dialog").showModal();};
$("cancel-group").onclick=()=>$("group-dialog").close();
$("group-form").addEventListener("submit",async e=>{
  e.preventDefault();const name=$("group-name").value.trim();if(!name)return;
  const {data:room,error}=await supabase.from("rooms").insert({name,created_by:currentUser.id}).select().single();
  if(error){notify("Erro ao criar grupo: "+error.message);return;}
  const {error:memberError}=await supabase.from("room_members").insert({room_id:room.id,user_id:currentUser.id,role:"admin"});
  if(memberError){notify("Grupo criado, mas houve erro ao adicionar você: "+memberError.message);return;}
  const emails=$("group-emails").value.split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
  for(const email of emails){const result=await addMemberByEmail(room.id,email);if(result)notify(result);}
  $("group-dialog").close();currentRoom=null;await loadRooms();await selectRoom(room.id);notify("Grupo criado!");
});
async function addMemberByEmail(roomId,email){
  const {data:user,error}=await supabase.from("profiles").select("id").eq("email",email).maybeSingle();
  if(error)return `Não foi possível procurar ${email}: ${error.message}`;
  if(!user)return `${email} ainda não tem uma conta no ByLordChat.`;
  const {error:insertError}=await supabase.from("room_members").insert({room_id:roomId,user_id:user.id,role:"member"});
  if(insertError&&insertError.code!=="23505")return `Não foi possível adicionar ${email}: ${insertError.message}`;
  return null;
}
$("add-member").onclick=()=>{$("member-email").value="";$("member-dialog").showModal();};
$("cancel-member").onclick=()=>$("member-dialog").close();
$("member-form").addEventListener("submit",async e=>{
  e.preventDefault();const email=$("member-email").value.trim().toLowerCase();
  const result=await addMemberByEmail(currentRoom.id,email);$("member-dialog").close();
  if(result)notify(result);else notify("Participante adicionado!");
});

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
  if(!navigator.mediaDevices.getDisplayMedia){notify("Seu navegador não permite compartilhar tela neste dispositivo.");return;}
  try{
    const screen=await navigator.mediaDevices.getDisplayMedia({video:true});
    const track=screen.getVideoTracks()[0];
    for(const pc of peerConnections.values()){
      const sender=pc.getSenders().find(s=>s.track?.kind==="video");
      if(sender)await sender.replaceTrack(track);
    }
    const localVideo=$("local-video");localVideo.srcObject=screen;
    track.onended=async()=>{
      const camera=localStream?.getVideoTracks()[0];
      for(const pc of peerConnections.values()){
        const sender=pc.getSenders().find(s=>s.track?.kind==="video");
        if(sender&&camera)await sender.replaceTrack(camera);
      }
      localVideo.srcObject=localStream;
    };
    setCallStatus("Compartilhando sua tela.");
  }catch(error){notify("Compartilhamento cancelado ou não permitido.");}
};
$("call-file-button").onclick=()=>$("call-file").click();
$("call-file").addEventListener("change",async()=>{
  const file=$("call-file").files[0];$("call-file").value="";
  if(!file||!currentCall)return;
  if(file.size>25*1024*1024){notify("O limite por arquivo é 25 MB.");return;}
  const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,"_");
  const path=`calls/${currentCall.id}/${currentUser.id}/${Date.now()}_${safeName}`;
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

/* ALTERNAR TEMA CLARO E ESCURO */
(function(){
  const button = document.getElementById("theme-toggle");
  if(!button) return;

  const savedTheme = localStorage.getItem("bylordchat-theme") || "dark";

  document.documentElement.setAttribute(
    "data-theme",
    savedTheme === "light" ? "light" : "dark"
  );

  button.textContent = savedTheme === "light" ? "🌙" : "☀️";

  button.addEventListener("click", function(){
    const currentTheme =
      document.documentElement.getAttribute("data-theme");

    const newTheme = currentTheme === "light" ? "dark" : "light";

    document.documentElement.setAttribute("data-theme", newTheme);
    localStorage.setItem("bylordchat-theme", newTheme);

    button.textContent = newTheme === "light" ? "🌙" : "☀️";
  });
})();

