import os from 'node:os';
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';

let handler = async (m, { conn }) => {
    try {
        const read = (path) => {
            try {
                return fs.readFileSync(path, 'utf8').trim();
            } catch {
                return null;
            }
        };

        const formatBytes = (bytes) => {
            if (bytes === null || !Number.isFinite(Number(bytes))) return 'N/A';

            const units = ['B', 'KB', 'MB', 'GB', 'TB'];
            let size = Number(bytes);
            let i = 0;

            while (size >= 1024 && i < units.length - 1) {
                size /= 1024;
                i++;
            }

            return `${size.toFixed(2)} ${units[i]}`;
        };

        const formatTime = (seconds) => {
            if (!Number.isFinite(seconds)) return 'N/A';

            const d = Math.floor(seconds / 86400);
            const h = Math.floor(seconds % 86400 / 3600);
            const min = Math.floor(seconds % 3600 / 60);
            const s = Math.floor(seconds % 60);

            return [
                d && `${d}d`,
                h && `${h}h`,
                min && `${min}m`,
                `${s}s`
            ].filter(Boolean).join(' ');
        };

        // Cgroup v2 / v1
        const memLimit =
            read('/sys/fs/cgroup/memory.max') ||
            read('/sys/fs/cgroup/memory/memory.limit_in_bytes');

        const memUsage =
            read('/sys/fs/cgroup/memory.current') ||
            read('/sys/fs/cgroup/memory/memory.usage_in_bytes');

        const cpuRaw =
            read('/sys/fs/cgroup/cpu.max');

        const cpuUsageRaw =
            read('/sys/fs/cgroup/cpu.stat');

        const cpuQuota =
            cpuRaw?.split(/\s+/)[0];

        const cpuPeriod =
            cpuRaw?.split(/\s+/)[1];

        const cpuLimit = cpuQuota === 'max'
            ? 'No cgroup quota'
            : cpuQuota && cpuPeriod
                ? `${(Number(cpuQuota) / Number(cpuPeriod)).toFixed(2)} vCPU`
                : 'N/A';

        const memoryLimit =
            memLimit === 'max' ||
            (Number(memLimit) > 1e18)
                ? null
                : Number(memLimit);

        const memoryUsed =
            memUsage ? Number(memUsage) : null;

        const memoryPercent =
            memoryLimit && memoryUsed !== null
                ? `${(memoryUsed / memoryLimit * 100).toFixed(2)}%`
                : 'N/A';

        // Host information
        const cpus = os.cpus();
        const processMemory = process.memoryUsage();

        // CPU usage since previous sample
        const cpuSnapshot = () => {
            return os.cpus().map(cpu => ({
                idle: cpu.times.idle,
                total: Object.values(cpu.times).reduce((a, b) => a + b, 0)
            }));
        };

        const before = cpuSnapshot();

        // Measure real process execution time
        const start = performance.now();
        await new Promise(resolve => setTimeout(resolve, 100));
        const elapsed = performance.now() - start;

        const after = cpuSnapshot();

        const cpuUsage = before.map((cpu, i) => {
            const idle = after[i].idle - cpu.idle;
            const total = after[i].total - cpu.total;

            return total > 0 ? 100 * (1 - idle / total) : 0;
        });

        const avgCpu = cpuUsage.length
            ? `${(cpuUsage.reduce((a, b) => a + b, 0) / cpuUsage.length).toFixed(2)}%`
            : 'N/A';

        // Actual machine uptime
        const output = `
乂 *PING & SYSTEM INFO*

⚡ *RESPONSE*
   • Execution: ${elapsed.toFixed(2)} ms
   • Process Uptime: ${formatTime(process.uptime())}
   • Host Uptime: ${formatTime(os.uptime())}

乂 *CONTAINER RESOURCES*

🧠 *CPU*
   • Allocation: ${cpuLimit}
   • Host CPU Usage: ${avgCpu}
   • CPU Cores: ${cpus.length}

💾 *MEMORY*
   • Container Limit: ${formatBytes(memoryLimit)}
   • Container Used: ${formatBytes(memoryUsed)}
   • Container Usage: ${memoryPercent}

乂 *HOST INFORMATION*

   • OS: ${os.type()}
   • Platform: ${os.platform()}
   • Kernel: ${os.release()}
   • Architecture: ${os.arch()}
   • Hostname: ${os.hostname()}
   • CPU: ${cpus[0]?.model || 'Unknown'}
   • Host RAM: ${formatBytes(os.totalmem())}
   • Host RAM Free: ${formatBytes(os.freemem())}

乂 *NODE.JS PROCESS*

   • Node.js: ${process.version}
   • Process RAM: ${formatBytes(processMemory.rss)}
   • Heap Used: ${formatBytes(processMemory.heapUsed)}
   • Heap Total: ${formatBytes(processMemory.heapTotal)}
   • PID: ${process.pid}
`.trim();

        await conn.sendMessage(m.chat, {
            text: output
        }, { quoted: m });

    } catch (error) {
        console.error('System Info Error:', error);
        await m.reply(`❌ *SYSTEM ERROR*\n\n${error.message}`);
    }
};

handler.help = ['ping', 'os', 'system', 'sysinfo'];
handler.tags = ['info'];
handler.command = /^(ping|os|system|sysinfo)$/i;
handler.limit = false;

export default handler;