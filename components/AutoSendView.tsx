import React, { useState, useEffect } from "react";
import { Lead, LeadStatus } from "../types.ts";
import { startCampaignWorker, stopCampaignWorker } from "../services/campaignWorker.ts";

interface Account {
  id: number | string;
  email: string;
  stage: number;
  reputation_score: number;
  target_send: number;
  sent_count: number;
  spam_rate: number;
  delivery_count: number;
  inbox_rate: number;
  reversed_count: number;
  reply_rate: number;
  is_warming_up: boolean;
  send_interval_seconds: number;
  access_token?: string;
  refresh_token?: string;
}

interface AutoSendViewProps {
  campaign: { subject: string; body: string };
  leads: Lead[];
  onStatusUpdate: (id: string, status: LeadStatus) => void;
}

const AutoSendView: React.FC<AutoSendViewProps> = ({
  campaign,
  leads,
  onStatusUpdate,
}) => {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [globalInterval, setGlobalInterval] = useState(() => {
    const saved = localStorage.getItem("cr_global_interval");
    return saved ? parseInt(saved, 10) : 300;
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(() => {
    const state = JSON.parse(localStorage.getItem('cr_campaign_state') || '{}');
    return !!state.running;
  });
  const [isCheckingReplies, setIsCheckingReplies] = useState(false);
  const [replies, setReplies] = useState<any[]>([]);
  const [selectedReply, setSelectedReply] = useState<any | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  useEffect(() => {
    fetchAccounts();

    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === "coldreach_accounts") {
        fetchAccounts();
      }
    };
    
    const handleCampaignStateChange = () => {
      const state = JSON.parse(localStorage.getItem('cr_campaign_state') || '{}');
      setIsSending(!!state.running);
    };

    const handleAccountsUpdated = () => {
      fetchAccounts();
    };

    window.addEventListener("storage", handleStorageChange);
    window.addEventListener("cr_campaign_state_updated", handleCampaignStateChange);
    window.addEventListener("cr_accounts_updated", handleAccountsUpdated);
    
    return () => {
      window.removeEventListener("storage", handleStorageChange);
      window.removeEventListener("cr_campaign_state_updated", handleCampaignStateChange);
      window.removeEventListener("cr_accounts_updated", handleAccountsUpdated);
    };
  }, []);

  const fetchAccounts = async () => {
    try {
      const storedAccounts = localStorage.getItem("coldreach_accounts");
      if (storedAccounts) {
        setAccounts(JSON.parse(storedAccounts));
      } else {
        setAccounts([]);
      }
    } catch (error) {
      console.error("Failed to fetch accounts from localStorage:", error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleUpdateAccount = async (
    id: number | string,
    field: keyof Account,
    value: number,
  ) => {
    const updatedAccounts = accounts.map((acc) =>
      acc.id === id ? { ...acc, [field]: value } : acc,
    );
    setAccounts(updatedAccounts);
    localStorage.setItem("coldreach_accounts", JSON.stringify(updatedAccounts));
  };

  const applyGlobalInterval = async () => {
    const updatedAccounts = accounts.map((acc) => ({
      ...acc,
      send_interval_seconds: globalInterval,
    }));
    setAccounts(updatedAccounts);
    localStorage.setItem("coldreach_accounts", JSON.stringify(updatedAccounts));
    
    const state = JSON.parse(localStorage.getItem('cr_campaign_state') || '{}');
    localStorage.setItem('cr_campaign_state', JSON.stringify({
      ...state,
      interval: globalInterval
    }));
    
    alert("Global interval applied to all accounts.");
  };

  const getLifespanStatus = (acc: Account) => {
    const totalSent = acc.sent_count || 0;
    const replies = acc.reply_rate || 0; // This is actually reply count in our current logic
    
    let score = 50; // Base score
    
    if (totalSent > 0) {
      const replyPercentage = (replies / totalSent) * 100;
      if (replyPercentage > 10) score += 30;
      else if (replyPercentage > 5) score += 15;
      else if (replyPercentage < 1) score -= 10;
    }
    
    if (acc.is_warming_up) score -= 20;

    if (score > 75) return { label: "Strong", color: "bg-emerald-100 text-emerald-700" };
    if (score >= 40) return { label: "Average", color: "bg-amber-100 text-amber-700" };
    return { label: "Weak", color: "bg-rose-100 text-rose-700" };
  };

  const handleStartSending = async () => {
    if (!campaign.body) {
      alert("Please set up your campaign body first.");
      return;
    }

    const activeAccounts = accounts.filter(
      (acc) => !acc.is_warming_up && acc.access_token,
    );
    if (activeAccounts.length === 0) {
      alert(
        "No active accounts available for sending. Please connect an account and ensure it is not in warm-up mode.",
      );
      return;
    }

    const pendingLeads = leads.filter((l) => {
      if (l.status !== LeadStatus.TO_SEND || !l.email) return false;
      try {
        const sentLeads = JSON.parse(
          localStorage.getItem("coldreach_sent_leads") || "[]",
        );
        return !sentLeads.includes(l.id);
      } catch (e) {
        return true;
      }
    });

    if (pendingLeads.length === 0) {
      alert("No pending leads with email addresses found.");
      return;
    }

    if (isSending) {
      stopCampaignWorker();
      setIsSending(false);
    } else {
      const state = JSON.parse(localStorage.getItem('cr_campaign_state') || '{}');
      localStorage.setItem('cr_campaign_state', JSON.stringify({
        ...state,
        running: true,
        interval: globalInterval
      }));
      startCampaignWorker();
      setIsSending(true);
    }
  };

  const handleCheckReplies = async () => {
    setIsCheckingReplies(true);
    let totalRepliesFound = 0;
    let allReplies: any[] = [];

    try {
      const activeAccounts = accounts.filter((acc) => acc.access_token);
      let updatedAccounts = [...accounts];

      for (const acc of activeAccounts) {
        try {
          const response = await fetch("/.netlify/functions/check-replies", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              access_token: acc.access_token,
              refresh_token: acc.refresh_token,
            }),
          });

          if (response.ok) {
            const data = await response.json();
            if (data.replyCount > 0) {
              totalRepliesFound += data.replyCount;
              if (data.replies) {
                allReplies = [...allReplies, ...data.replies.map((r: any) => ({ ...r, accountEmail: acc.email }))];
              }
              updatedAccounts = updatedAccounts.map((a) => {
                if (a.id === acc.id) {
                  return {
                    ...a,
                    reply_rate: Math.min(
                      100,
                      (a.reply_rate || 0) + data.replyCount,
                    ),
                    delivery_count: (a.delivery_count || 0) + data.replyCount,
                  };
                }
                return a;
              });
            }
          }
        } catch (err) {
          console.error(`Failed to check replies for ${acc.email}`, err);
        }
      }

      setAccounts(updatedAccounts);
      localStorage.setItem(
        "coldreach_accounts",
        JSON.stringify(updatedAccounts),
      );

      if (allReplies.length > 0) {
        setReplies(allReplies);
        setSelectedReply(allReplies[0]);
        setIsModalOpen(true);
      } else {
        alert("Checked all accounts. No new replies found.");
      }
    } catch (error) {
      console.error("Failed to check replies:", error);
      alert("Failed to check replies.");
    } finally {
      setIsCheckingReplies(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-500 pb-24">
      <div>
        <h2 className="text-3xl font-black text-slate-900 tracking-tight">
          Auto-Send View
        </h2>
        <p className="text-slate-500 mt-2 font-medium">
          Manage your automated sending limits and monitor reputation metrics
          across all connected accounts.
        </p>
      </div>

      {/* Global Tools */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row gap-6 items-end justify-between">
        <div className="flex-1">
          <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">
            Global Sending Interval (Seconds)
          </label>
          <p className="text-xs text-slate-400 mb-3">
            Set the rest time between each email send to prevent getting banned
            by Gmail algorithms.
          </p>
          <div className="flex items-center gap-4">
            <input
              type="number"
              value={globalInterval}
              onChange={(e) => {
                const val = Number(e.target.value);
                setGlobalInterval(val);
                localStorage.setItem("cr_global_interval", val.toString());
              }}
              className="w-32 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm font-bold text-slate-700 outline-none focus:border-blue-500 transition"
              min="60"
            />
            <button
              onClick={applyGlobalInterval}
              className="bg-slate-900 text-white px-6 py-2 rounded-xl text-xs font-bold hover:bg-slate-800 transition shadow-md"
            >
              Apply to All
            </button>
          </div>
        </div>
        <div className="w-full md:w-auto mt-4 md:mt-0 flex flex-col md:flex-row gap-3">
          <button
            onClick={handleCheckReplies}
            disabled={isCheckingReplies}
            className="w-full md:w-auto bg-slate-100 text-slate-700 px-6 py-4 rounded-xl text-sm font-black hover:bg-slate-200 transition shadow-sm flex items-center justify-center gap-2 disabled:opacity-50 border border-slate-200"
          >
            {isCheckingReplies ? "Checking..." : "Check Replies"}
          </button>
          <button
            onClick={handleStartSending}
            className={`w-full md:w-auto px-8 py-4 rounded-xl text-sm font-black transition shadow-lg flex items-center justify-center gap-2 ${
              isSending 
                ? "bg-rose-600 hover:bg-rose-700 text-white shadow-rose-500/30" 
                : "bg-blue-600 hover:bg-blue-700 text-white shadow-blue-500/30"
            }`}
          >
            {isSending ? (
              <span className="flex items-center gap-1">
                Working
                <span className="flex gap-0.5 ml-1">
                  <span className="animate-[bounce_1s_infinite_0ms] text-lg leading-none">.</span>
                  <span className="animate-[bounce_1s_infinite_200ms] text-lg leading-none">.</span>
                  <span className="animate-[bounce_1s_infinite_400ms] text-lg leading-none">.</span>
                </span>
              </span>
            ) : (
              <>
                <svg
                  className="w-5 h-5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M13 10V3L4 14h7v7l9-11h-7z"
                  />
                </svg>
                Start Sending Campaign
              </>
            )}
          </button>
        </div>
      </div>

      {/* Accounts Table */}
      <div className="bg-white border border-slate-200 rounded-[2rem] overflow-hidden shadow-2xl shadow-slate-100/50">
        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left whitespace-nowrap">
            <thead>
              <tr className="bg-slate-50/50 text-slate-400 text-[9px] font-black uppercase tracking-[0.2em] border-b border-slate-100">
                <th className="px-6 py-5">Gmail Account</th>
                <th className="px-6 py-5">Target Send</th>
                <th className="px-6 py-5">Sent</th>
                <th className="px-6 py-5">Spam Rate</th>
                <th className="px-6 py-5">Delivery</th>
                <th className="px-6 py-5">Inbox Rate</th>
                <th className="px-6 py-5">Reply Rate</th>
                <th className="px-6 py-5">Reversed</th>
                <th className="px-6 py-5">Lifespan Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs font-bold">
              {accounts.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-6 py-12 text-center text-slate-400 font-bold uppercase tracking-widest text-[10px]"
                  >
                    No accounts connected. Go to Settings to connect Gmail
                    accounts.
                  </td>
                </tr>
              ) : (
                accounts.map((acc) => (
                  <tr key={acc.id} className="hover:bg-slate-50 transition">
                    <td className="px-6 py-4 text-slate-900 font-medium">
                      <div className="flex items-center gap-2">
                        <div
                          className={`w-2 h-2 rounded-full ${acc.is_warming_up ? "bg-emerald-500 animate-pulse" : "bg-amber-500"}`}
                        ></div>
                        {acc.email}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <input
                        type="number"
                        value={acc.target_send}
                        onChange={(e) =>
                          handleUpdateAccount(
                            acc.id,
                            "target_send",
                            Number(e.target.value),
                          )
                        }
                        className="w-20 bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 outline-none focus:border-blue-500 transition"
                        min="1"
                      />
                    </td>
                    <td className="px-6 py-4 text-blue-600">
                      {acc.sent_count}
                    </td>
                    <td className="px-6 py-4 text-rose-500">
                      {acc.spam_rate}%
                    </td>
                    <td className="px-6 py-4 text-emerald-600">
                      {acc.delivery_count}
                    </td>
                    <td className="px-6 py-4 text-emerald-600">
                      {acc.inbox_rate}%
                    </td>
                    <td className="px-6 py-4 text-blue-600">
                      {acc.reply_rate || 0}%
                    </td>
                    <td className="px-6 py-4 text-amber-600">
                      {acc.reversed_count}
                    </td>
                    <td className="px-6 py-4">
                      <span
                        className={`px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest ${getLifespanStatus(acc).color}`}
                      >
                        {
                          getLifespanStatus(acc)
                            .label
                        }
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Card View */}
        <div className="md:hidden p-4 space-y-4">
          {accounts.length === 0 ? (
            <div className="text-center text-slate-400 font-bold uppercase tracking-widest text-[10px] py-8">
              No accounts connected. Go to Settings to connect Gmail accounts.
            </div>
          ) : (
            accounts.map((acc) => (
              <div
                key={acc.id}
                className="border border-slate-100 p-5 rounded-2xl shadow-sm bg-slate-50 flex flex-col gap-4"
              >
                <div className="flex justify-between items-center">
                  <div className="flex items-center gap-2">
                    <div
                      className={`w-2 h-2 rounded-full ${acc.is_warming_up ? "bg-emerald-500 animate-pulse" : "bg-amber-500"}`}
                    ></div>
                    <span className="font-bold text-[11px] text-slate-900">
                      {acc.email}
                    </span>
                  </div>
                  <span
                    className={`px-2 py-1 rounded-full text-[8px] font-black uppercase tracking-widest ${getLifespanStatus(acc).color}`}
                  >
                    {
                      getLifespanStatus(acc)
                        .label
                    }
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-4 text-[10px]">
                  <div>
                    <span className="text-slate-400 uppercase tracking-widest block mb-1">
                      Target Send
                    </span>
                    <input
                      type="number"
                      value={acc.target_send}
                      onChange={(e) =>
                        handleUpdateAccount(
                          acc.id,
                          "target_send",
                          Number(e.target.value),
                        )
                      }
                      className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1 font-bold text-slate-700 outline-none focus:border-blue-500 transition"
                      min="1"
                    />
                  </div>
                  <div>
                    <span className="text-slate-400 uppercase tracking-widest block mb-1">
                      Sent
                    </span>
                    <span className="font-bold text-blue-600 text-xs">
                      {acc.sent_count}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 uppercase tracking-widest block mb-1">
                      Reply Rate
                    </span>
                    <span className="font-bold text-blue-600 text-xs">
                      {acc.reply_rate || 0}%
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 uppercase tracking-widest block mb-1">
                      Inbox Rate
                    </span>
                    <span className="font-bold text-emerald-600 text-xs">
                      {acc.inbox_rate}%
                    </span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-5xl h-[80vh] flex overflow-hidden">
            {/* Left side: List of emails */}
            <div className="w-1/3 border-r border-slate-200 bg-slate-50 flex flex-col h-full">
              <div className="p-4 border-b border-slate-200 bg-white flex justify-between items-center">
                <h3 className="font-bold text-slate-900">New Replies ({replies.length})</h3>
                <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg>
                </button>
              </div>
              <div className="overflow-y-auto flex-1 p-2 space-y-2">
                {replies.map((reply) => (
                  <div 
                    key={reply.id} 
                    onClick={() => setSelectedReply(reply)}
                    className={`p-3 rounded-xl cursor-pointer transition border ${selectedReply?.id === reply.id ? 'bg-blue-50 border-blue-200' : 'bg-white border-slate-200 hover:border-blue-300'}`}
                  >
                    <div className="text-xs text-slate-500 mb-1 truncate">To: {reply.accountEmail}</div>
                    <div className="font-bold text-sm text-slate-900 truncate">{reply.from}</div>
                    <div className="text-sm text-slate-700 truncate">{reply.subject}</div>
                  </div>
                ))}
              </div>
            </div>
            
            {/* Right side: Preview */}
            <div className="w-2/3 bg-white flex flex-col h-full">
              {selectedReply ? (
                <>
                  <div className="p-6 border-b border-slate-200">
                    <h2 className="text-xl font-bold text-slate-900 mb-2">{selectedReply.subject}</h2>
                    <div className="flex justify-between items-center text-sm text-slate-500">
                      <div>From: <span className="font-medium text-slate-900">{selectedReply.from}</span></div>
                      <div>{selectedReply.date}</div>
                    </div>
                  </div>
                  <div className="p-6 overflow-y-auto flex-1 text-slate-700 whitespace-pre-wrap">
                    {selectedReply.snippet}
                    <div className="mt-4 text-sm text-slate-400 italic">(Full body preview not available in snippet mode)</div>
                  </div>
                  <div className="p-4 border-t border-slate-200 bg-slate-50 flex justify-end">
                    <button className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-2 rounded-lg font-medium transition shadow-sm flex items-center gap-2">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6"></path></svg>
                      Reply in App
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-center h-full text-slate-400">
                  Select an email to preview
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AutoSendView;
