import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const $ = (id) => document.getElementById(id);
const cfgKey = "bylordchat_supabase";
let supabase, currentUser, currentRoom, messageChannel, roomChannel, rooms = [], isRegister = false;

function show(id){$(id).classList.remove("hidden")}
function hide(id){$(id).classList.add("hidden")}
function notify(message){const el=$("app-notice");el.textContent=message;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),3800)}
function initials(value="B"){return value.trim().slice(0,1).toUpperCase()||"B"}
function safeText(value=""){return String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}

function showConfig(){show("config-screen");hide("auth-screen");hide("app-screen")}
function showAuth(){hide("config-screen");show("auth-screen");hide("app-screen")}
function showApp(){hide("config-screen");hide("auth-screen");show("app-screen")}
function initClient(url,key){supabase=createClient(url,key);}

const SUPABASE_URL = "https://extmszqyxywswwbzqdai.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_FfMBabh6ho6OZFA60gcJTQ_JUVk2TK8";

initClient(SUPABASE_URL, SUPABASE_ANON_KEY);
hide("config-screen");
start();

async function start(){
  const {data:{session},error}=await supabase.auth.getSession();
  if(error){showAuth();$("auth-message").textContent=error.message;return}
  if(session){currentUser=session.user;await enterApp()}else showAuth();
  supabase.auth.onAuthStateChange(async(_event,session)=>{
    if(session){currentUser=session.user;await enterApp()}else{currentUser=null;currentRoom=null;cleanupChannels();showAuth()}
  });
}

$("tab-login").onclick=()=>setAuthMode(false);
$("tab-register").onclick=()=>setAuthMode(true);
function setAuthMode(register){isRegister=register;$("tab-login").classList.toggle("active",!register);$("tab-register").classList.toggle("active",register);$("name-wrap").classList.toggle("hidden",!register);$("auth-submit").textContent=register?"Criar conta":"Entrar";$("password").autocomplete=register?"new-password":"current-password";$("auth-message").textContent=""}
$("auth-form").addEventListener("submit",async e=>{
  e.preventDefault();$("auth-submit").disabled=true;$("auth-message").textContent="Aguarde...";
  const email=$("email").value.trim(),password=$("password").value;
  let result;
  if(isRegister){const display_name=$("display-name").value.trim();if(!display_name){$("auth-message").textContent="Informe seu nome.";$("auth-submit").disabled=false;return}
    result=await supabase.auth.signUp({email,password,options:{data:{display_name}}});
  }else result=await supabase.auth.signInWithPassword({email,password});
  $("auth-submit").disabled=false;
  if(result.error){$("auth-message").textContent=result.error.message;return}
  if(isRegister&&!result.data.session){$("auth-message").textContent="Conta criada! Confira seu e-mail para confirmar o cadastro e depois entre.";return}
  $("auth-message").textContent="Conectando...";
});

async function enterApp(){
  showApp();
  const {data:profile}=await supabase.from("profiles").select("display_name,email").eq("id",currentUser.id).maybeSingle();
  const name=profile?.display_name||currentUser.user_metadata?.display_name||currentUser.email?.split("@")[0]||"Usuário";
  $("user-name").textContent=name;$("user-email").textContent=currentUser.email||"";$("user-avatar").textContent=initials(name);
  await loadRooms();
  subscribeRooms();
}
$("logout").onclick=()=>supabase.auth.signOut();

async function loadRooms(){
  const {data:members,error}=await supabase.from("room_members").select("room_id,rooms(id,name,created_at)").eq("user_id",currentUser.id);
  if(error){notify("Não foi possível carregar os grupos: "+error.message);return}
  rooms=(members||[]).map(x=>x.rooms).filter(Boolean).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
  renderRooms();
  if(currentRoom){const found=rooms.find(r=>r.id===currentRoom.id);if(!found){currentRoom=null;showWelcome()}}
  if(!currentRoom&&rooms.length)selectRoom(rooms[0].id);
}
function renderRooms(){
  const list=$("room-list");list.innerHTML="";
  if(!rooms.length){list.innerHTML='<div class="empty-small">Você ainda não participa de grupos.<br>Crie um para começar.</div>';return}
  rooms.forEach(room=>{const b=document.createElement("button");b.className="room-item"+(currentRoom?.id===room.id?" active":"");b.innerHTML=`<span class="avatar">${safeText(initials(room.name))}</span><span>${safeText(room.name)}</span>`;b.onclick=()=>selectRoom(room.id);list.appendChild(b)});
}
function showWelcome(){show("welcome-panel");hide("messages");hide("composer");hide("add-member");$("room-title").textContent="Bem-vindo ao ByLordChat";$("room-subtitle").textContent="Selecione uma conversa para começar";$("room-avatar").textContent="#";renderRooms()}
async function selectRoom(id){
  const room=rooms.find(r=>r.id===id);if(!room)return;
  currentRoom=room;renderRooms();hide("welcome-panel");show("messages");show("composer");show("add-member");
  $("room-title").textContent=room.name;$("room-subtitle").textContent="Grupo · ByLordChat";$("room-avatar").textContent=initials(room.name);
  $("app-screen").classList.add("mobile-chat");
  await loadMessages();subscribeMessages();
}
function cleanupChannels(){if(messageChannel)supabase.removeChannel(messageChannel);if(roomChannel)supabase.removeChannel(roomChannel);messageChannel=null;roomChannel=null}
function subscribeRooms(){if(roomChannel)supabase.removeChannel(roomChannel);roomChannel=supabase.channel("room-members-"+currentUser.id).on("postgres_changes",{event:"*",schema:"public",table:"room_members",filter:`user_id=eq.${currentUser.id}`},()=>loadRooms()).subscribe()}
function subscribeMessages(){
  if(messageChannel)supabase.removeChannel(messageChannel);
  messageChannel=supabase.channel("messages-"+currentRoom.id).on("postgres_changes",{event:"INSERT",schema:"public",table:"messages",filter:`room_id=eq.${currentRoom.id}`},payload=>appendMessage(payload.new)).subscribe();
}
async function loadMessages(){
  const box=$("messages");box.innerHTML='<div class="empty-small">Carregando mensagens...</div>';
  const {data,error}=await supabase.from("messages").select("*").eq("room_id",currentRoom.id).order("created_at",{ascending:true}).limit(200);
  if(error){box.innerHTML="";notify("Erro ao carregar mensagens: "+error.message);return}
  box.innerHTML="";(data||[]).forEach(appendMessage);box.scrollTop=box.scrollHeight;
}
async function appendMessage(msg){
  if(!currentRoom||msg.room_id!==currentRoom.id)return;
  const box=$("messages");if(box.querySelector(".empty-small"))box.innerHTML="";
  const mine=msg.sender_id===currentUser.id;
  const {data:profile}=await supabase.from("profiles").select("display_name").eq("id",msg.sender_id).maybeSingle();
  const sender=mine?"Você":(profile?.display_name||"Participante");
  const date=new Date(msg.created_at).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"});
  const article=document.createElement("article");article.className="message"+(mine?" mine":"");
  let file="";
  if(msg.file_path){
    const {data}=await supabase.storage.from("chat-files").createSignedUrl(msg.file_path,3600);
    if(data?.signedUrl)file=`<a class="file-link" href="${data.signedUrl}" target="_blank" rel="noopener">📎 ${safeText(msg.file_name||"Baixar arquivo")}</a>`;
  }
  article.innerHTML=`<div class="message-meta">${safeText(sender)} · ${safeText(date)}</div>${msg.content?`<div class="message-text">${safeText(msg.content)}</div>`:""}${file}`;
  box.appendChild(article);box.scrollTop=box.scrollHeight;
}
$("composer").addEventListener("submit",async e=>{
  e.preventDefault();if(!currentRoom)return;
  const content=$("message-input").value.trim();if(!content)return;
  $("send-message").disabled=true;
  const {error}=await supabase.from("messages").insert({room_id:currentRoom.id,sender_id:currentUser.id,content});
  $("send-message").disabled=false;
  if(error){notify("Não foi possível enviar: "+error.message);return}
  $("message-input").value="";
});
$("attach-file").onclick=()=>$("file-input").click();
$("file-input").addEventListener("change",async()=>{
  const file=$("file-input").files[0];if(!file||!currentRoom)return;
  if(file.size>25*1024*1024){notify("O limite inicial por arquivo é 25 MB.");$("file-input").value="";return}
  notify("Enviando arquivo...");
  const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,"_");
  const path=`${currentRoom.id}/${currentUser.id}/${Date.now()}_${safeName}`;
  const {error:uploadError}=await supabase.storage.from("chat-files").upload(path,file,{upsert:false,contentType:file.type||"application/octet-stream"});
  if(uploadError){notify("Falha no envio: "+uploadError.message);$("file-input").value="";return}
  const {error}=await supabase.from("messages").insert({room_id:currentRoom.id,sender_id:currentUser.id,content:"",file_path:path,file_name:file.name,file_type:file.type});
  if(error)notify("Arquivo enviado, mas não foi possível publicar a mensagem: "+error.message);else notify("Arquivo enviado!");
  $("file-input").value="";
});

$("new-group").onclick=$("welcome-create").onclick=()=>{$("group-name").value="";$("group-emails").value="";$("group-dialog").showModal()};
$("cancel-group").onclick=()=>$("group-dialog").close();
$("group-form").addEventListener("submit",async e=>{
  e.preventDefault();const name=$("group-name").value.trim();if(!name)return;
  const {data:room,error}=await supabase.from("rooms").insert({name,created_by:currentUser.id}).select().single();
  if(error){notify("Erro ao criar grupo: "+error.message);return}
  const {error:memberError}=await supabase.from("room_members").insert({room_id:room.id,user_id:currentUser.id,role:"admin"});
  if(memberError){notify("Grupo criado, mas houve erro ao adicionar você: "+memberError.message);return}
  const emails=$("group-emails").value.split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
  for(const email of emails){const result=await addMemberByEmail(room.id,email);if(result)notify(result)}
  $("group-dialog").close();await loadRooms();selectRoom(room.id);notify("Grupo criado!");
});
async function addMemberByEmail(roomId,email){
  const {data:user,error}=await supabase.from("profiles").select("id").eq("email",email).maybeSingle();
  if(error)return `Não foi possível procurar ${email}: ${error.message}`;
  if(!user)return `${email} ainda não tem uma conta no ByLordChat.`;
  const {error:insertError}=await supabase.from("room_members").insert({room_id:roomId,user_id:user.id,role:"member"});
  if(insertError&&insertError.code!=="23505")return `Não foi possível adicionar ${email}: ${insertError.message}`;
  return null;
}
$("add-member").onclick=()=>{$("member-email").value="";$("member-dialog").showModal()};
$("cancel-member").onclick=()=>$("member-dialog").close();
$("member-form").addEventListener("submit",async e=>{
  e.preventDefault();const email=$("member-email").value.trim().toLowerCase();const result=await addMemberByEmail(currentRoom.id,email);$("member-dialog").close();if(result)notify(result);else notify("Participante adicionado!");
});
$("mobile-back").onclick=()=>$("app-screen").classList.remove("mobile-chat");
// ===== CHAMADAS DE VIDEO BYLORDCHAT =====

let currentCall = null;
let localStream = null;
let callChannel = null;
let peerConnections = new Map();

const callConfig = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" }
  ]
};

function updateCallStatus(message) {
  const status = document.getElementById("call-status");
  if (status) status.textContent = message;
}
async function startLocalMedia() {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: true
    });

    const video = document.getElementById("local-video");
    if (video) video.srcObject = localStream;

    updateCallStatus("Câmera e microfone ativados!");
    return true;
  } catch (error) {
    updateCallStatus("Não foi possível acessar câmera ou microfone.");
    console.error(error);
    return false;
  }
}

document.getElementById("toggle-mic")?.addEventListener("click", () => {
  if (!localStream) return;
  const track = localStream.getAudioTracks()[0];
  if (track) track.enabled = !track.enabled;
});

document.getElementById("toggle-camera")?.addEventListener("click", () => {
  if (!localStream) return;
  const track = localStream.getVideoTracks()[0];
  if (track) track.enabled = !track.enabled;
});
async function shareCallScreen() {
  try {
    const screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: true
    });

    const screenTrack = screenStream.getVideoTracks()[0];

    for (const peer of peerConnections.values()) {
      const sender = peer.getSenders().find(s => s.track?.kind === "video");
      if (sender) await sender.replaceTrack(screenTrack);
    }

    const video = document.getElementById("local-video");
    if (video) video.srcObject = screenStream;

    screenTrack.onended = () => {
      if (video && localStream) video.srcObject = localStream;
      peerConnections.forEach(peer => {
        const sender = peer.getSenders().find(s => s.track?.kind === "video");
        const cameraTrack = localStream?.getVideoTracks()[0];
        if (sender && cameraTrack) sender.replaceTrack(cameraTrack);
      });
    };

    updateCallStatus("Compartilhamento de tela ativo!");
  } catch (error) {
    updateCallStatus("Compartilhamento de tela cancelado ou indisponível.");
  }
}

document.getElementById("share-screen")?.addEventListener("click", shareCallScreen);
async function sendCallFile(file) {
  if (!file || !currentCall || !currentUser) {
    notify("Entre em uma chamada antes de enviar arquivos.");
    return;
  }

  const path = `${currentCall.id}/${Date.now()}_${file.name}`;

  const { error } = await supabase.storage
    .from("chat-files")
    .upload(path, file);

  if (error) {
    notify("Erro ao enviar arquivo: " + error.message);
    return;
  }

  const { data } = supabase.storage
    .from("chat-files")
    .getPublicUrl(path);

  const { error: signalError } = await supabase
    .from("call_signals")
    .insert({
      call_id: currentCall.id,
      sender_id: currentUser.id,
      signal_type: "file",
      payload: {
        name: file.name,
        url: data.publicUrl
      }
    });

  if (signalError) {
    notify("Arquivo enviado, mas não foi possível avisar os participantes.");
    return;
  }

  notify("Arquivo enviado!");
}

document.getElementById("call-file-button")?.addEventListener("click", () => {
  document.getElementById("call-file")?.click();
});

document.getElementById("call-file")?.addEventListener("change", event => {
  const file = event.target.files?.[0];
  if (file) sendCallFile(file);
  event.target.value = "";
});
