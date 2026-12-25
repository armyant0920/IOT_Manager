using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.Linq;
using System.Web;

namespace Csharp_MVC_WebSite.Models
{
    public class IOT
    {
        [Required]
        public string wifiIP { get; set; }
        public string mac { get; set; }
        public string desc { get; set; }

        public bool swtich { get; set; }

        public DateTime start_time { get; set; }
        public DateTime end_time { get; set;}

        public int interval { get; set; }
    }
}