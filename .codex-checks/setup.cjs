const mongoose = require('../server/node_modules/mongoose');
const jwt = require('../server/node_modules/jsonwebtoken');
require('../server/node_modules/dotenv').config({path:'server/.env'});
(async()=>{
await mongoose.connect('mongodb://127.0.0.1:27017/codie_module2_sync_check',{serverSelectionTimeoutMS:10000});
const users=['Teacher','Student A','Student B'].map((name)=>({_id:new mongoose.Types.ObjectId(),name:`Sync Check ${name}`,email:`sync-${new mongoose.Types.ObjectId()}@example.invalid`,isAdmin:false,isBlocked:false,avatarUrl:"http://localhost:3000/javascript.png"}));
await mongoose.connection.collection('users').insertMany(users);
const sessions=users.map(u=>({id:String(u._id),name:u.name,email:u.email,isAdmin:false,token:jwt.sign({id:String(u._id),name:u.name},process.env.ACCESS_TOKEN_SECRET,{expiresIn:'1h'})}));
const request=async(user,path,body)=>{const response=await fetch('http://localhost:5002/api/classrooms'+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${user.token}`},body:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw new Error(JSON.stringify(data));return data.data};
const created=await request(sessions[0],'',{name:'Module 2 synchronization check',language:'JavaScript',maxParticipants:5,joinPolicy:'automatic'});
for(const user of sessions.slice(1))await request(user,'/join',{joinCode:created.classroom.joinCode});
require('fs').writeFileSync('.codex-checks/sessions.json',JSON.stringify({sessions,classroom:created.classroom}));
console.log('Created isolated test classroom',created.classroom._id);
await mongoose.disconnect();
})().catch(e=>{console.error(e.message);process.exit(1)});

