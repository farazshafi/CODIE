export const Track={Source:{Camera:"camera",ScreenShare:"screen_share"}};
export const RoomEvent={TrackSubscribed:"track",TrackUnsubscribed:"untrack",Disconnected:"disconnect",TrackPublished:"published",Reconnecting:"reconnecting",Reconnected:"reconnected"};
// The real classroom page imports these; its non-exam media panel stays unmounted.
export const ConnectionState = { Connected: "connected", Disconnected: "disconnected" };
export const DisconnectReason = { PARTICIPANT_REMOVED: 4 };
export const createLocalAudioTrack = async () => { throw new Error("Outside exam layout fixture"); };
export const createLocalVideoTrack = createLocalAudioTrack;
export const createLocalScreenTracks = createLocalAudioTrack;
export class Room {
 localParticipant={publishTrack:async()=>{}};
 listeners=new Map();publications=[];remoteParticipants=new Map();
 on(name,fn){this.listeners.set(name,[...(this.listeners.get(name)||[]),fn]);return this;}
 emit(name,...args){this.listeners.get(name)?.forEach(fn=>fn(...args));}
 async connect(url,token,options){
  const claims=JSON.parse(atob(token.split(".")[1]));
  window.__mediaEvents??=[];window.__mediaEvents.push({kind:"connect",room:claims.video.room,options});
  const id=claims.video.room.split("-").at(-1);
  const participant={identity:id,trackPublications:new Map()};
  for(const source of ["camera","screen_share"]){
   const canvas=document.createElement("canvas");canvas.width=640;canvas.height=360;
   const context=canvas.getContext("2d");context.fillStyle=source==="camera"?"#374151":"#064e3b";context.fillRect(0,0,640,360);context.fillStyle="white";context.font="26px sans-serif";context.fillText(source,30,60);
   const stream=canvas.captureStream(1),track=stream.getVideoTracks()[0];
   const publication={source,setSubscribed:on=>{window.__mediaEvents.push({kind:"subscribe",room:claims.video.room,source,on});if(on)this.emit("track",{mediaStreamTrack:track},publication);}};
   this.publications.push({track,publication});participant.trackPublications.set(source,publication);
  }
  this.room=claims.video.room;this.remoteParticipants.set(id,participant);
 }
 async disconnect(){this.publications.forEach(({track})=>track.stop());window.__mediaEvents?.push({kind:"disconnect",room:this.room});}
}
