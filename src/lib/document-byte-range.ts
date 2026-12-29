// A single byte range, inclusive input but exclusive end internally.
// Unsupported multiple ranges may be ignored by serving the full resource.
export function documentByteRange(value:string|null,size:number):{start:number;end:number}|null|"invalid"{
 if(!value||value.includes(","))return null;
 const match=/^bytes=(\d*)-(\d*)$/i.exec(value.trim());
 if(!match||(!match[1]&&!match[2])||size<1)return "invalid";
 const first=match[1]?Number(match[1]):null,last=match[2]?Number(match[2]):null;
 if((first!==null&&!Number.isSafeInteger(first))||(last!==null&&!Number.isSafeInteger(last)))return "invalid";
 if(first===null){if(!last)return "invalid";return {start:Math.max(0,size-last),end:size};}
 if(first>=size||(last!==null&&last<first))return "invalid";
 return {start:first,end:last===null?size:Math.min(size,last+1)};
}
