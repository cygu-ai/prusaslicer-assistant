#pragma once

#include <string>

#include <wx/panel.h>
#include <wx/timer.h>

#include "Slic3r/App/Mcp/McpServerStatus.hpp"
#include "Slic3r/Biz/Platform/ListenerScope.hpp"

class wxBoxSizer;
class wxButton;
class wxFrame;
class wxStaticText;
class wxWebView;

namespace Slic3r::App::Desktop {

/**
 * @brief Panel on the right side of the main window that shows the AI assistant.
 *
 * It only starts the assistant's local service, passes it the connection to the MCP server of
 * PrusaSlicer and shows its page. Everything else lives in the service, so that this class
 * touches as little of PrusaSlicer as possible.
 */
class AssistantPanel : public wxPanel, public Mcp::IMcpServerStatusListener
{
public:
    /** Puts the panel next to the content of the window. Does nothing without a web view. */
    static void attach(wxFrame* frame, wxWindow* content);

    void on_mcp_server_status_changed(const Mcp::McpServerStatus& status) override;

private:
    explicit AssistantPanel(wxFrame* frame);

    void toggle();
    void set_open(bool open);
    void update();
    void start_service();
    void on_poll();
    void on_script_message(const wxString& message);
    void show_message(const wxString& text, bool offer_enable = false);
    void show_page(const wxString& url);
    void set_width(int width);
    void load_layout();
    void save_layout() const;

    wxFrame* m_frame;
    wxPanel* m_body{nullptr};
    wxBoxSizer* m_body_sizer{nullptr};
    wxWindow* m_sash{nullptr};
    wxPanel* m_notice{nullptr};
    wxStaticText* m_message{nullptr};
    wxButton* m_enable{nullptr};
    wxWebView* m_web_view{nullptr};
    wxTimer m_poll_timer;
    wxString m_announce_file;
    int m_poll_count{0};
    int m_width{420};
    bool m_is_open{false};
    /// The connection that the service was last given.
    std::string m_linked_url;
    std::string m_linked_key;
    Biz::ListenerScope<Mcp::IMcpServerStatusListener, Mcp::McpServerStatusModel, AssistantPanel>
        m_status_listener_scope;
};

} // namespace Slic3r::App::Desktop
