import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { getPrisma } from '@/lib/db';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
export const runtime='nodejs';
const schema=z.object({stage:z.enum(['NEW','CONTACTED','CONSULTATION','PROPOSAL','WON','LOST']),followUpAt:z.string().datetime().nullable(),salesNote:z.string().trim().max(2000)}).strict();
export async function PATCH(req:Request,{params}:{params:Promise<{id:string}>}){
 try {await requireRole(['ADMIN']);} catch {return NextResponse.json({error:'Forbidden'},{status:403});}
 if(req.headers.get('sec-fetch-site')==='cross-site') return NextResponse.json({error:'Forbidden'},{status:403});
 const parsed=schema.safeParse(await req.json().catch(()=>null));
 if(!parsed.success)return NextResponse.json({error:'Invalid sales update'},{status:400});
 const {id}=await params;
 const prisma=getPrisma();
 const updated=await prisma.$transaction(async tx=>{
 await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))::text`;
 const lead=await tx.otwLead.findUnique({where:{id},select:{metadata:true}});
 if(!lead)return false;
 const metadata=lead.metadata && typeof lead.metadata==='object' && !Array.isArray(lead.metadata)?lead.metadata:{};
 await tx.otwLead.update({where:{id},data:{metadata:{...metadata,salesWorkflow:{...parsed.data,updatedAt:new Date().toISOString()}} as Prisma.InputJsonValue}});
 return true;
 });
 return updated?NextResponse.json({ok:true}):NextResponse.json({error:'Lead not found'},{status:404});
}
