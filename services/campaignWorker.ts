import { LeadStatus } from '../types.ts';

let workerInterval: any = null;

export const startCampaignWorker = () => {
  if (workerInterval) {
    clearInterval(workerInterval);
  }

  const runWorker = async () => {
    const state = JSON.parse(localStorage.getItem('cr_campaign_state') || '{}');
    if (!state.running) {
      if (workerInterval) clearInterval(workerInterval);
      return;
    }

    const now = Date.now();
    const intervalMs = (state.interval || 300) * 1000;
    
    if (state.lastSent && now - state.lastSent < intervalMs) {
      return; // Not time yet
    }

    // Reload fresh data from localStorage
    const accounts = JSON.parse(localStorage.getItem('coldreach_accounts') || '[]');
    const activeAccounts = accounts.filter((acc: any) => !acc.is_warming_up && acc.access_token);
    
    if (activeAccounts.length === 0) {
      stopCampaignWorker();
      return;
    }

    // Find next lead
    const currentUser = JSON.parse(localStorage.getItem('cr_pro_auth_user_v2') || '{}');
    if (!currentUser.id) return;
    
    const leads = JSON.parse(localStorage.getItem(`cr_leads_${currentUser.id}`) || '[]');
    const pendingLeads = leads.filter((l: any) => {
      if (l.status !== LeadStatus.TO_SEND || !l.email) return false;
      try {
        const sentLeads = JSON.parse(localStorage.getItem('coldreach_sent_leads') || '[]');
        return !sentLeads.includes(l.id);
      } catch (e) {
        return true;
      }
    });

    if (pendingLeads.length === 0) {
      stopCampaignWorker();
      return;
    }

    const lead = pendingLeads[0];
    
    // Mark as sending immediately
    const updateLeadStatus = (id: string, status: string) => {
      const currentLeads = JSON.parse(localStorage.getItem(`cr_leads_${currentUser.id}`) || '[]');
      const updatedLeads = currentLeads.map((l: any) => l.id === id ? { ...l, status } : l);
      localStorage.setItem(`cr_leads_${currentUser.id}`, JSON.stringify(updatedLeads));
      window.dispatchEvent(new Event('cr_leads_updated'));
    };
    
    updateLeadStatus(lead.id, LeadStatus.SENDING);

    // Pick an account
    const acc = activeAccounts.find((a: any) => (a.sent_count || 0) < (a.target_send || 5));
    
    if (!acc) {
      stopCampaignWorker();
      return;
    }

    const campaign = JSON.parse(localStorage.getItem(`cr_campaign_${currentUser.id}`) || '{}');
    const subject = campaign.subject || "Hello from ColdReach Pro";
    
    // Use basicReplace for consistent personalization
    const { basicReplace } = await import('./emailService.ts');
    const { result: personalizedSubject } = basicReplace(subject, lead);
    const { result: personalizedBody } = basicReplace(campaign.body || "", lead);

    try {
      const response = await fetch('/.netlify/functions/send-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          access_token: acc.access_token,
          refresh_token: acc.refresh_token,
          to: lead.email,
          subject: personalizedSubject,
          body: personalizedBody
        })
      });

      if (response.ok) {
        updateLeadStatus(lead.id, LeadStatus.SENT);
        
        try {
          const sentLeads = JSON.parse(localStorage.getItem('coldreach_sent_leads') || '[]');
          if (!sentLeads.includes(lead.id)) {
            sentLeads.push(lead.id);
            localStorage.setItem('coldreach_sent_leads', JSON.stringify(sentLeads));
          }
        } catch (e) {}

        const currentAccounts = JSON.parse(localStorage.getItem('coldreach_accounts') || '[]');
        const updatedAccounts = currentAccounts.map((a: any) => 
          a.id === acc.id ? { ...a, sent_count: (a.sent_count || 0) + 1 } : a
        );
        localStorage.setItem('coldreach_accounts', JSON.stringify(updatedAccounts));
        window.dispatchEvent(new Event('cr_accounts_updated'));
        
        // Update state
        localStorage.setItem('cr_campaign_state', JSON.stringify({
          ...state,
          lastSent: Date.now()
        }));
        window.dispatchEvent(new Event('cr_campaign_state_updated'));
      } else {
        updateLeadStatus(lead.id, LeadStatus.TO_SEND);
      }
    } catch (err) {
      console.error("Failed to send email via worker", err);
      updateLeadStatus(lead.id, LeadStatus.TO_SEND);
    }
  };

  runWorker();
  workerInterval = setInterval(runWorker, 5000);
};

export const stopCampaignWorker = () => {
  if (workerInterval) {
    clearInterval(workerInterval);
    workerInterval = null;
  }
  const state = JSON.parse(localStorage.getItem('cr_campaign_state') || '{}');
  localStorage.setItem('cr_campaign_state', JSON.stringify({
    ...state,
    running: false
  }));
  window.dispatchEvent(new Event('cr_campaign_state_updated'));
};
