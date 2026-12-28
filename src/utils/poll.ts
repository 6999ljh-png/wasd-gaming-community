export type PollDraft={question:string;options:string[];multiple:boolean;hours:number};
export type PollSummary=PollDraft&{voters:number;ends:number};
export type PollResult=PollSummary&{counts:number[];mine:number[];closed:boolean;now:number};
export const newPoll=():PollDraft=>({question:'',options:['',''],multiple:false,hours:24});
export function validPoll(poll:PollDraft){
  const answers=poll.options.map(v=>v.normalize('NFKC').replace(/\s+/g,'').toLowerCase());
  return !!poll.question.trim()&&answers.length>=2&&answers.length<=6&&answers.every(Boolean)&&
    new Set(answers).size===answers.length;
}
