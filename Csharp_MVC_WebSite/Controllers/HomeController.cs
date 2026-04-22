using Csharp_MVC_WebSite.Filter;
using System.Web.Mvc;

namespace Csharp_MVC_WebSite.Controllers
{
    [LogActionFilter]
    public class HomeController : Controller
    {
        public ActionResult Index()
        {
            return View();
        }

        public ActionResult About()
        {
            if (User.Identity.IsAuthenticated)
            {
                ViewBag.Status = "authorized";
                ViewBag.Name = User.Identity.Name;
            }
            else
            {
                ViewBag.Status = "unauthorized";
            }
            return View();
        }

        public ActionResult Contact()
        {
            ViewBag.Message = "IoT Manager 聯絡資訊";
            return View();
        }
    }
}
