-- 多个授权共享根目录支持
-- primary = 安装时选择的主共享文件夹；extra:<名称> = 应用设置中新增的可访问文件夹。
ALTER TABLE mailboxes ADD COLUMN root_id TEXT NOT NULL DEFAULT 'primary';
ALTER TABLE files ADD COLUMN root_id TEXT NOT NULL DEFAULT 'primary';
