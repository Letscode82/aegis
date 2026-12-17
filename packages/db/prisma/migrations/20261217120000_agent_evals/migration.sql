-- AG3: per-agent eval suite (sample tickets + expected outcomes).
-- {requirePassing:boolean, cases:[{id,name,input,assertion}]}. When
-- requirePassing is true, publishing the agent is blocked until all cases pass.
ALTER TABLE "AgentDefinition" ADD COLUMN "evalsJson" JSONB NOT NULL DEFAULT '{}';
