import crypto from 'node:crypto';
import type { Express } from 'express';
import { z } from 'zod';
import { pool } from '../src/db/index.ts';
import { hasPermission } from './rbac.ts';
import type { ChatContext } from './chat.ts';
import { nextMissionState, cairoInstant, validMissionRange, type MissionStatus } from './missionMath.ts';
import { appendAuditPg } from './pgStore.ts';
import type { PoolClient } from 'pg';

const CreateSchema=z.object({employeeUid:z.string().min(1).max(120).optional(),destination:z.string().trim().min(1).max(160),purpose:z.string().trim().min(1).max(500),plannedStart:z.string().max(40),plannedEnd:z.string().max(40)}).strict();
const ActionSchema=z.object({version:z.number().int().min(1),action:z.enum(['approve','reject','start','submit','complete','cancel','correct','close_stale']),reason:z.string().trim().max(500).optional(),result:z.string().trim().max(2000).optional(),actualStart:z.string().max(40).optional(),actualEnd:z.string().max(40).optional()}).strict();
class MissionError extends Error { constructor(public statusCode:number,message:string){super(message);} }
function fail(code:number,msg:string):never{throw new MissionError(code,msg);}
async function tx<T>(fn:(c:PoolClient)=>Promise<T>):Promise<T>{const c=await pool.connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
const columns='m.id,m.employee_uid,m.created_by_uid,m.destination,m.purpose,m.planned_start,m.planned_end,m.actual_start,m.actual_end,m.status,m.result,m.decision_reason,m.version,m.created_at,m.updated_at';
async function lockEmployee(c:PoolClient,uid:string,active=false){const r=await c.query('SELECT uid,status FROM employees WHERE uid=$1 FOR UPDATE',[uid]);if(!r.rowCount||(active&&r.rows[0].status!=='active'))fail(404,'الموظف غير متاح.');}
async function overlap(c:PoolClient,uid:string,id:string,a:Date,b:Date,actual:boolean){
  const q=actual?
  `SELECT 1 FROM office_missions WHERE employee_uid=$1 AND id<>$2 AND status IN ('running','submitted','completed') AND actual_start < $4 AND COALESCE(actual_end,'infinity'::timestamptz)>$3 LIMIT 1`:
  `SELECT 1 FROM office_missions WHERE employee_uid=$1 AND id<>$2 AND status IN ('approved','running','submitted') AND planned_start < $4 AND planned_end > $3 LIMIT 1`;
  if((await c.query(q,[uid,id,a,b])).rowCount)fail(409,'توجد مأمورية متداخلة لنفس الموظف.');
}
export function registerMissionRoutes(app:Express,ctx:ChatContext){
  const {requireAuth,asyncHandler}=ctx;
  app.get('/api/missions',requireAuth,asyncHandler(async(req,res)=>{
    const me=req.employee!,manager=hasPermission(me,'missions.manage');
    if(!manager&&!hasPermission(me,'missions.use')){res.status(403).json({error:'لا تملك صلاحية المأموريات.'});return;}
    const page=Number(req.query.page??1);if(!Number.isSafeInteger(page)||page<1||page>10000){res.status(400).json({error:'صفحة غير صالحة.'});return;}
    const r=await pool.query(`SELECT ${columns},e.full_name AS employee_name FROM office_missions m JOIN employees e ON e.uid=m.employee_uid WHERE ($1::boolean OR m.employee_uid=$2) ORDER BY m.created_at DESC,m.id LIMIT 101 OFFSET $3`,[manager,me.uid,(page-1)*100]);
    res.json({missions:r.rows.slice(0,100),hasMore:r.rows.length>100,canManage:manager,timezone:'Africa/Cairo',employees:manager?(await pool.query("SELECT uid,full_name FROM employees WHERE status='active' AND role<>'member' ORDER BY full_name")).rows:[]});
  }));
  app.post('/api/missions',requireAuth,asyncHandler(async(req,res)=>{
    const me=req.employee!,manager=hasPermission(me,'missions.manage');if(!manager&&!hasPermission(me,'missions.use')){res.status(403).json({error:'لا تملك الصلاحية.'});return;}
    const parsed=CreateSchema.safeParse(req.body);if(!parsed.success){res.status(400).json({error:'بيانات المأمورية غير صالحة.'});return;}
    const p=parsed.data,uid=p.employeeUid??me.uid;if(uid!==me.uid&&!manager){res.status(403).json({error:'لا تملك صلاحية إسناد مأمورية.'});return;}
    const a=cairoInstant(p.plannedStart),b=cairoInstant(p.plannedEnd);if(!a||!b||!validMissionRange(a,b)){res.status(400).json({error:'المدة غير صالحة؛ تحقق من توقيت القاهرة والحد 72 ساعة.'});return;}
    const record=await tx(async c=>{await lockEmployee(c,uid,true);const id=crypto.randomUUID();const {rows:[m]}=await c.query("INSERT INTO office_missions(id,employee_uid,created_by_uid,destination,purpose,planned_start,planned_end) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *",[id,uid,me.uid,p.destination,p.purpose,a,b]);await appendAuditPg({actorUid:me.uid,actorUsername:me.username,actorName:me.fullName,action:'إنشاء مأمورية',module:'missions',targetType:'mission',targetId:id,details:'إنشاء طلب مأمورية',newValues:{employeeUid:uid,status:'pending',plannedStart:a.toISOString(),plannedEnd:b.toISOString()}},{client:c,required:true});return m;});
    res.status(201).json({mission:record});
  }));
  app.post('/api/missions/:id/action',requireAuth,asyncHandler(async(req,res)=>{
    const me=req.employee!,manager=hasPermission(me,'missions.manage'),user=hasPermission(me,'missions.use');
    if(!manager&&!user){res.status(403).json({error:'لا تملك الصلاحية.'});return;}
    const parsed=ActionSchema.safeParse(req.body);if(!parsed.success){res.status(400).json({error:'إجراء غير صالح.'});return;}
    const p=parsed.data;
    const record=await tx(async c=>{
      const initial=(await c.query('SELECT employee_uid FROM office_missions WHERE id=$1',[req.params.id])).rows[0];
      if(!initial||(!manager&&initial.employee_uid!==me.uid))fail(404,'المأمورية غير موجودة.');
      await lockEmployee(c,initial.employee_uid);
      const m=(await c.query('SELECT * FROM office_missions WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!m)fail(404,'المأمورية غير موجودة.');
      if(m.version!==p.version)fail(409,'تغيرت المأمورية؛ حدّث الصفحة.');
      const owns=m.employee_uid===me.uid, next=nextMissionState(m.status as MissionStatus,p.action,owns,manager);
      if(!next)fail(409,'الإجراء غير مسموح في هذه الحالة أو لا تملك صلاحية الاعتماد.');
      const now:Date=(await c.query('SELECT clock_timestamp() AS now')).rows[0].now;
      let start:Date|null=m.actual_start,end:Date|null=m.actual_end,result:string=m.result,reason:string=m.decision_reason;
      if(['reject','cancel','correct','close_stale'].includes(p.action)&&!p.reason)fail(400,'يلزم توضيح السبب.');
      if(p.action==='approve'){if(+m.planned_end<=+now)fail(409,'انتهت الفترة المخططة.');await overlap(c,m.employee_uid,m.id,m.planned_start,m.planned_end,false);}
      if(p.action==='start'){if(!user&&!manager)fail(403,'لا تملك الصلاحية.');if(+now<+m.planned_start-15*60000||+now>=+m.planned_end)fail(409,'خارج الفترة المخططة؛ اطلب تكليفًا جديدًا.');await overlap(c,m.employee_uid,m.id,now,new Date(+now+1),true);start=now;end=null;}
      if(p.action==='submit'){if(!start||!validMissionRange(start,now))fail(409,'مدة غير صالحة؛ راجع المدير.');if(!p.result)fail(400,'يلزم تقرير النتيجة.');end=now;result=p.result;await overlap(c,m.employee_uid,m.id,start,end,true);}
      if(p.action==='correct'){const a=p.actualStart?cairoInstant(p.actualStart):null,b=p.actualEnd?cairoInstant(p.actualEnd):null;if(!a||!b||!validMissionRange(a,b)||+b>+now)fail(400,'فترة التصحيح غير صالحة.');await overlap(c,m.employee_uid,m.id,a,b,true);start=a;end=b;}
      if(p.action==='close_stale'){const b=p.actualEnd?cairoInstant(p.actualEnd):null;if(!start||!b||!validMissionRange(start,b)||+b>+now)fail(400,'وقت العودة غير صالح: يجب أن يكون بعد البدء الفعلي بما لا يزيد عن 72 ساعة وألا يكون في المستقبل.');await overlap(c,m.employee_uid,m.id,start,b,true);end=b;result=p.result||'سُجّلت العودة بمعرفة المدير لأن الموظف لم يسجلها.';}
      if(p.action==='complete'&&(!start||!end||!validMissionRange(start,end)))fail(409,'لا توجد مدة مكتملة صالحة.');
      if(p.reason)reason=p.reason;
      const {rows:[updated]}=await c.query('UPDATE office_missions SET status=$2,actual_start=$3,actual_end=$4,result=$5,decision_reason=$6,version=version+1,updated_at=$7 WHERE id=$1 RETURNING *',[m.id,next,start,end,result,reason,now]);
      await appendAuditPg({actorUid:me.uid,actorUsername:me.username,actorName:me.fullName,action:'إجراء مأمورية: '+p.action,module:'missions',targetType:'mission',targetId:m.id,details:p.reason??'تغيير حالة مأمورية',prevValues:{status:m.status,actualStart:m.actual_start,actualEnd:m.actual_end,version:m.version},newValues:{status:next,actualStart:start,actualEnd:end,version:updated.version}},{client:c,required:true});
      return updated;
    });
    res.json({mission:record});
  }));
}
